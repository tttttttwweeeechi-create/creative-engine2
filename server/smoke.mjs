const base = process.env.CE_API_URL || 'http://127.0.0.1:3000';
const assert = (condition, message) => { if (!condition) throw new Error(message); };
async function call(path, { method = 'GET', body, cookie } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(method + ' ' + path + ' failed: ' + response.status + ' ' + JSON.stringify(data));
  return { data, response };
}
const suffix = crypto.randomUUID().slice(0, 8);
const password = 'CreativeEngineSmoke!2026';
const firstEmail = 'ce-smoke-' + suffix + '@example.test';
const secondEmail = 'ce-invite-' + suffix + '@example.test';
const outsiderEmail = 'ce-outsider-' + suffix + '@example.test';

const health = await call('/api/health');
assert(health.data.ok && health.data.database === 'connected', 'Health/database check failed.');
const googleStart = await fetch(base+'/api/auth/google', {redirect:'manual'});
assert(googleStart.status===302 && googleStart.headers.get('location')?.includes('authError=google_not_configured'), 'Google sign-in must explain when OAuth credentials are not configured.');


const first = await call('/api/auth/register', { method: 'POST', body: { email: firstEmail, password, displayName: 'Smoke Owner' } });
const ownerCookie = first.response.headers.get('set-cookie')?.split(';')[0];
assert(first.data.user?.email === firstEmail && ownerCookie, 'First account registration/session failed.');
const me = await call('/api/auth/me', { cookie: ownerCookie });
assert(me.data.user?.id === first.data.user.id, 'Session restoration failed.');
assert(first.data.user?.emailVerified === false, 'New account email verification state was not returned.');
const resetExisting = await call('/api/auth/password-reset/request', { method:'POST', body:{email:firstEmail} });
const resetMissing = await call('/api/auth/password-reset/request', { method:'POST', body:{email:'no-account-'+suffix+'@example.test'} });
assert(resetExisting.data.message === resetMissing.data.message, 'Password reset must not reveal whether an account exists.');
const invalidReset = await fetch(base+'/api/auth/password-reset/confirm', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:'not-a-real-token',password:'NewCreativePassword!2026'})});
assert(invalidReset.status===400, 'An invalid password-reset token must be rejected.');


const created = await call('/api/projects', { method: 'POST', cookie: ownerCookie, body: { name: 'Smoke project', projectData: JSON.stringify({ version: 1, title: 'Initial' }) } });
assert(created.data.ok && created.data.id && created.data.updatedAt, 'Cloud project creation failed.');
const updated = await call('/api/projects', { method: 'POST', cookie: ownerCookie, body: { name: 'Smoke project v2', projectId: created.data.id, expectedUpdatedAt: created.data.updatedAt, projectData: JSON.stringify({ version: 2, title: 'Updated' }) } });
assert(updated.data.ok && updated.data.historySaved, 'Cloud project update/recovery snapshot failed.');
const history = await call('/api/projects/' + created.data.id + '/versions', { cookie: ownerCookie });
assert(history.data.items?.length === 1, 'Project version history was not saved.');
await call('/api/projects/' + created.data.id + '/versions/' + history.data.items[0].id + '/restore', { method: 'POST', cookie: ownerCookie, body: {} });
const restored = await call('/api/projects/' + created.data.id, { cookie: ownerCookie });
assert(JSON.parse(restored.data.projectData).version === 1, 'Project version restore failed.');

await call('/api/exports/sync', { method: 'POST', cookie: ownerCookie, body: { count: 0 } });
const exportId = 'exp_smoke_' + suffix;
await call('/api/exports/reserve', { method: 'POST', cookie: ownerCookie, body: { exportId } });
const completed = await call('/api/exports/complete', { method: 'POST', cookie: ownerCookie, body: { exportId } });
const repeated = await call('/api/exports/complete', { method: 'POST', cookie: ownerCookie, body: { exportId } });
assert(completed.data.count === 1 && repeated.data.count === 1, 'Export completion idempotency failed.');

const team = await call('/api/team', { cookie: ownerCookie });
assert(team.data.role?.role === 'owner', 'First account did not become workspace owner.');
await call('/api/team/projects', { method: 'POST', cookie: ownerCookie, body: { name: 'Shared smoke project', description: 'Integration test' } });
const invite = await call('/api/team/invites', { method: 'POST', cookie: ownerCookie, body: { email: secondEmail } });
assert(invite.data.emailed === false && invite.data.joinUrl, 'Shareable team invite was not created.');
const inviteCode = new URL(invite.data.joinUrl, base).searchParams.get('invite');
assert(inviteCode, 'Team invite code was not included in the link.');

const second = await call('/api/auth/register', { method: 'POST', body: { email: secondEmail, password, displayName: 'Smoke Member' } });
const memberCookie = second.response.headers.get('set-cookie')?.split(';')[0];
assert(memberCookie, 'Second account registration failed.');
const invitedTeamPreview = await call('/api/team', { cookie: memberCookie });
assert(invitedTeamPreview.data.pendingInvite === true && invitedTeamPreview.data.role === null, 'Opening the team tab must not create a separate workspace before accepting an invitation.');
await call('/api/team/join', { method: 'POST', cookie: memberCookie, body: { code: inviteCode } });
const members = await call('/api/team', { cookie: ownerCookie });
assert(members.data.members?.length === 2, 'Team invitation acceptance failed.');
const sharedProjectId = members.data.projects?.[0]?.id;
assert(sharedProjectId, 'Workspace project was not returned to its members.');
const outsider = await call('/api/auth/register', { method: 'POST', body: { email: outsiderEmail, password, displayName: 'Smoke Outsider' } });
const outsiderCookie = outsider.response.headers.get('set-cookie')?.split(';')[0];
assert(outsiderCookie, 'Outsider account registration failed.');
const outsiderTeam = await call('/api/team', { cookie: outsiderCookie });
assert(outsiderTeam.data.role?.role === 'owner', 'A new account did not receive its own workspace.');
assert(outsiderTeam.data.members?.length === 1 && outsiderTeam.data.projects?.length === 0, 'Workspace data leaked between unrelated accounts.');
const crossWorkspaceUpdate = await fetch(base + '/api/team/projects/' + sharedProjectId, { method:'PUT', headers:{'Content-Type':'application/json',Cookie:outsiderCookie}, body:JSON.stringify({status:'Complete',expectedUpdatedAt:new Date().toISOString()}) });
assert(crossWorkspaceUpdate.status===404, 'An unrelated workspace must not update another workspace project.');
const crossWorkspaceDelete = await fetch(base + '/api/team/projects/' + sharedProjectId, { method:'DELETE', headers:{Cookie:outsiderCookie} });
assert(crossWorkspaceDelete.status===404, 'An unrelated workspace must not delete another workspace project.');



const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p7sAAAAASUVORK5CYII=';
const uploaded = await call('/api/assets', { method:'POST', cookie:ownerCookie, body:{ name:'tiny.png', mimeType:'image/png', dataBase64:pngBase64 } });
assert(uploaded.data.asset?.id && uploaded.data.asset?.fileUrl, 'Private media upload failed.');
const assetList = await call('/api/assets', { cookie:ownerCookie });
assert(assetList.data.items?.some(item=>item.id===uploaded.data.asset.id), 'Uploaded asset is missing from the library.');
const assetFile = await fetch(base + uploaded.data.asset.fileUrl, { headers:{ Cookie:ownerCookie } });
assert(assetFile.ok && assetFile.headers.get('content-type')==='image/png', 'Authenticated media download failed.');
const forbiddenAsset = await fetch(base + uploaded.data.asset.fileUrl, { headers:{ Cookie:memberCookie } });
assert(forbiddenAsset.status===404, 'Another account must not read a private media asset.');
await call('/api/assets/'+uploaded.data.asset.id, { method:'DELETE', cookie:ownerCookie });
const deletedAsset = await fetch(base + uploaded.data.asset.fileUrl, { headers:{ Cookie:ownerCookie } });
assert(deletedAsset.status===404, 'Deleted media asset remained accessible.');

const billing = await call('/api/billing/status', { cookie: ownerCookie });
assert(billing.data.enabled === false && billing.data.mode === 'disabled', 'Billing is not explicitly disabled.');
const paymentAttempt = await fetch(base + '/api/billing/initialize', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ planId: 'creator' }) });
assert(paymentAttempt.status === 503, 'Payment initialization must remain disabled.');
const unsafeDocs = await fetch(base + '/api/providers/learn', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ providerName: 'test', docsUrl: 'http://127.0.0.1/' }) });
assert(unsafeDocs.status === 400, 'Provider learner must reject non-HTTPS/private-network URLs.');

console.log('Independent API smoke tests passed: health, registration/session, project save/history/restore, export idempotency, private media upload/authorization/deletion, workspace-isolated team projects, invitation join and cross-workspace access denial.');
