import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { createAuthEmailRouter, sendVerificationEmail } from './auth-email.mjs';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { InferenceClient } from '@huggingface/inference';

const { Pool } = pg;
const app = express();
const port = Number(process.env.PORT || 3000);
const mediaDir = path.resolve(process.env.MEDIA_DIR || './data/media');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined });
const jwtSecret = process.env.JWT_SECRET;
if (!process.env.DATABASE_URL || !jwtSecret || jwtSecret.length < 32) { console.error('DATABASE_URL and JWT_SECRET (32+ chars) are required.'); process.exit(1); }
app.disable('x-powered-by');
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    directives: {
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      mediaSrc: ["'self'", 'blob:', 'https:'],
    },
  },
}));
app.use(cors({ origin: process.env.APP_ORIGIN || false, credentials: true }));
app.use(express.json({ limit: '20mb' }));
app.use('/media', express.static(mediaDir, { fallthrough: false, immutable: true, maxAge: '1y' }));
app.use('/api/auth', rateLimit({ windowMs: 900000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }));
app.use(['/api/intelligence', '/api/motion', '/api/vision', '/api/providers/elevenlabs', '/api/providers/learn'], rateLimit({ windowMs: 60000, limit: 12, standardHeaders: 'draft-7', legacyHeaders: false }));

function setSession(res, user) {
  const token = jwt.sign({ sub: user.id, email: user.email, ver: Number(user.token_version || 0) }, jwtSecret, { expiresIn: '7d', issuer: 'creative-engine-2' });
  res.setHeader('Set-Cookie', 'ce_session=' + encodeURIComponent(token) + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800' + (process.env.NODE_ENV === 'production' ? '; Secure' : ''));
}
function sessionToken(req) {
  const raw = req.headers.cookie || '';
  const cookie = raw.split(';').map(x => x.trim()).find(x => x.startsWith('ce_session='));
  return cookie ? decodeURIComponent(cookie.slice('ce_session='.length)) : req.headers.authorization?.replace(/^Bearer\s+/i, '');
}
async function auth(req, res, next) {
  try {
    const token = sessionToken(req); if (!token) return res.status(401).json({ ok:false, error:'Sign in to continue.' });
    const payload = jwt.verify(token, jwtSecret, { issuer:'creative-engine-2' });
    const result = await pool.query('SELECT id,email,display_name AS "displayName",email_verified_at AS "emailVerifiedAt",token_version FROM ce_users WHERE id=$1', [payload.sub]);
    if (!result.rowCount || Number(payload.ver || 0) !== Number(result.rows[0].token_version || 0)) return res.status(401).json({ ok:false, error:'Session is no longer valid. Please sign in again.' });
    req.user = result.rows[0]; next();
  } catch { return res.status(401).json({ ok:false, error:'Please sign in again.' }); }
}
const safeUser = u => ({ id:u.id, email:u.email, displayName:u.displayName, emailVerified:Boolean(u.emailVerifiedAt || u.email_verified_at) });


const privateMediaDir = path.resolve(process.env.PRIVATE_MEDIA_DIR || './data/private-media');
const ASSET_LIMIT_BYTES = 8 * 1024 * 1024;
const ASSET_TYPES = {
  'image/png': ['png', b => b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))],
  'image/jpeg': ['jpg', b => b[0]===0xff && b[1]===0xd8 && b[2]===0xff],
  'image/webp': ['webp', b => b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,12)==='WEBP'],
  'image/gif': ['gif', b => ['GIF87a','GIF89a'].includes(b.toString('ascii',0,6))],
  'audio/mpeg': ['mp3', b => b.toString('ascii',0,3)==='ID3' || (b[0]===0xff && (b[1]&0xe0)===0xe0)],
  'audio/wav': ['wav', b => b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,12)==='WAVE'],
  'audio/ogg': ['ogg', b => b.toString('ascii',0,4)==='OggS'],
  'audio/mp4': ['m4a', b => b.toString('ascii',4,8)==='ftyp'],
  'audio/webm': ['webm', b => b.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]))],
  'video/mp4': ['mp4', b => b.toString('ascii',4,8)==='ftyp'],
  'video/webm': ['webm', b => b.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]))],
  'video/quicktime': ['mov', b => b.toString('ascii',4,8)==='ftyp']
};
app.use('/api/assets', rateLimit({windowMs:60000,limit:30,standardHeaders:'draft-7',legacyHeaders:false}));
app.get('/api/assets',auth,async(req,res)=>{
  const r=await pool.query('SELECT id,name,mime_type AS "mimeType",size_bytes AS "sizeBytes",created_at AS "createdAt" FROM ce_assets WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 500',[req.user.id]);
  res.json({ok:true,items:r.rows});
});
app.post('/api/assets',auth,async(req,res)=>{
  const name=String(req.body?.name||'asset').replace(/[^a-zA-Z0-9._ -]/g,'_').slice(0,120)||'asset';
  const mime=String(req.body?.mimeType||'').toLowerCase();
  const encoded=String(req.body?.dataBase64||'');
  const type=ASSET_TYPES[mime];
  if(!type)return res.status(415).json({ok:false,error:'This media type is not supported. Upload PNG, JPEG, WebP, GIF, MP3, WAV, OGG, M4A, MP4, MOV or WebM.'});
  if(!encoded||encoded.length>Math.ceil(ASSET_LIMIT_BYTES*4/3)+8||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))return res.status(400).json({ok:false,error:'The media upload is invalid.'});
  const bytes=Buffer.from(encoded,'base64');
  if(!bytes.length||bytes.length>ASSET_LIMIT_BYTES)return res.status(413).json({ok:false,error:'Choose a media file no larger than 8 MB.'});
  if(!type[1](bytes))return res.status(415).json({ok:false,error:'The file content does not match its declared media type.'});
  const id=randomUUID(),ownerDir=path.join(privateMediaDir,req.user.id),filename=id+'.'+type[0],diskPath=path.join(ownerDir,filename);
  try{
    await mkdir(ownerDir,{recursive:true});
    await writeFile(diskPath,bytes,{flag:'wx',mode:0o600});
    const r=await pool.query('INSERT INTO ce_assets(id,owner_id,name,mime_type,size_bytes,storage_key) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,name,mime_type AS "mimeType",size_bytes AS "sizeBytes",created_at AS "createdAt"',[id,req.user.id,name,mime,bytes.length,filename]);
    res.status(201).json({ok:true,asset:{...r.rows[0],fileUrl:'/api/assets/'+id+'/file'}});
  }catch(e){
    await import('node:fs/promises').then(fs=>fs.unlink(diskPath).catch(()=>{}));
    console.error('Asset upload failed',e);
    res.status(500).json({ok:false,error:'Could not save this media asset.'});
  }
});
app.get('/api/assets/:id/file',auth,async(req,res)=>{
  const r=await pool.query('SELECT name,mime_type AS "mimeType",storage_key AS "storageKey" FROM ce_assets WHERE id=$1 AND owner_id=$2',[req.params.id,req.user.id]);
  if(!r.rowCount)return res.status(404).json({ok:false,error:'Media asset not found.'});
  const filePath=path.join(privateMediaDir,req.user.id,r.rows[0].storageKey);
  res.setHeader('Content-Type',r.rows[0].mimeType);
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Disposition','inline; filename="'+r.rows[0].name.replace(/[^a-zA-Z0-9._ -]/g,'_')+'"');
  res.sendFile(filePath,err=>{if(err&&!res.headersSent)res.status(err.statusCode===404?404:500).json({ok:false,error:'Media file could not be read.'});});
});
app.delete('/api/assets/:id',auth,async(req,res)=>{
  const r=await pool.query('DELETE FROM ce_assets WHERE id=$1 AND owner_id=$2 RETURNING storage_key AS "storageKey"',[req.params.id,req.user.id]);
  if(!r.rowCount)return res.status(404).json({ok:false,error:'Media asset not found.'});
  await import('node:fs/promises').then(fs=>fs.unlink(path.join(privateMediaDir,req.user.id,r.rows[0].storageKey)).catch(e=>{if(e.code!=='ENOENT')throw e;}));
  res.json({ok:true});
});

app.get('/api/jobs',auth,async(req,res)=>{const r=await pool.query('SELECT id,kind,status,input_data AS input,output_data AS output,created_at AS "createdAt" FROM ce_jobs WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 100',[req.user.id]);res.json({ok:true,items:r.rows});});
app.get('/api/health', async (_req,res) => { try { await pool.query('SELECT 1'); res.json({ok:true,name:'Creative Engine API',version:'1.0.0',database:'connected'}); } catch { res.status(503).json({ok:false,database:'unavailable'}); } });
app.post('/api/auth/register', async (req,res) => {
  const email=String(req.body?.email||'').trim().toLowerCase(), password=String(req.body?.password||''), displayName=String(req.body?.displayName||'').trim().slice(0,80);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length<10) return res.status(400).json({ok:false,error:'Enter a valid email and a password of at least 10 characters.'});
  try { const hash=await bcrypt.hash(password,12); const r=await pool.query('INSERT INTO ce_users(id,email,password_hash,display_name) VALUES($1,$2,$3,$4) RETURNING id,email,display_name AS "displayName",token_version,email_verified_at AS "emailVerifiedAt"',[randomUUID(),email,hash,displayName||email.split('@')[0]]); setSession(res,r.rows[0]); let emailVerificationSent=false; try { emailVerificationSent=await sendVerificationEmail(pool,r.rows[0]); } catch(error) { console.error('Registration verification email failed:',error instanceof Error?error.message:'unknown error'); } res.status(201).json({ok:true,user:safeUser(r.rows[0]),emailVerificationSent}); }
  catch(e) { if(e.code==='23505') return res.status(409).json({ok:false,error:'An account with this email already exists.'}); console.error(e); res.status(500).json({ok:false,error:'Could not create account.'}); }
});
app.post('/api/auth/login', async (req,res) => {
  const email=String(req.body?.email||'').trim().toLowerCase(), password=String(req.body?.password||'');
  try { const r=await pool.query('SELECT id,email,password_hash,display_name AS "displayName",token_version,email_verified_at AS "emailVerifiedAt" FROM ce_users WHERE email=$1',[email]); const u=r.rows[0]; if(!u || !(await bcrypt.compare(password,u.password_hash))) return res.status(401).json({ok:false,error:'Email or password is incorrect.'}); setSession(res,u); res.json({ok:true,user:safeUser(u)}); }
  catch(e) { console.error(e); res.status(500).json({ok:false,error:'Could not sign in.'}); }
});
app.post('/api/auth/logout',(_req,res)=>{res.setHeader('Set-Cookie','ce_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'+(process.env.NODE_ENV==='production'?'; Secure':''));res.json({ok:true});});
app.get('/api/auth/me',auth,(req,res)=>res.json({ok:true,user:safeUser(req.user)}));
app.use('/api/auth', createAuthEmailRouter({pool,auth}));

function googleRedirect(res,reason) {
  const base=(process.env.APP_PUBLIC_URL||'http://localhost:3000').replace(/\/$/,'');
  const target=new URL('/',base);
  target.searchParams.set('authError',reason);
  return res.redirect(target.toString());
}
function googleRedirectUri() {
  return process.env.GOOGLE_REDIRECT_URI || (process.env.APP_PUBLIC_URL||'http://localhost:3000').replace(/\/$/,'')+'/api/auth/google/callback';
}
app.get('/api/auth/google', (req,res) => {
  if(!process.env.GOOGLE_CLIENT_ID||!process.env.GOOGLE_CLIENT_SECRET) return googleRedirect(res,'google_not_configured');
  const state=randomUUID()+randomUUID();
  const signed=jwt.sign({purpose:'google_oauth',state},jwtSecret,{expiresIn:'10m',issuer:'creative-engine-2'});
  res.setHeader('Set-Cookie','ce_google_state='+encodeURIComponent(signed)+'; Path=/api/auth/google/callback; HttpOnly; SameSite=Lax; Max-Age=600'+(process.env.NODE_ENV==='production'?'; Secure':''));
  const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id',process.env.GOOGLE_CLIENT_ID);
  url.searchParams.set('redirect_uri',googleRedirectUri());
  url.searchParams.set('response_type','code');
  url.searchParams.set('scope','openid email profile');
  url.searchParams.set('state',state);
  url.searchParams.set('prompt','select_account');
  res.redirect(url.toString());
});
app.get('/api/auth/google/callback', async (req,res) => {
  const raw=req.headers.cookie||'';
  const stateCookie=raw.split(';').map(value=>value.trim()).find(value=>value.startsWith('ce_google_state='));
  const signedState=stateCookie?decodeURIComponent(stateCookie.slice('ce_google_state='.length)):'';
  res.setHeader('Set-Cookie','ce_google_state=; Path=/api/auth/google/callback; HttpOnly; SameSite=Lax; Max-Age=0'+(process.env.NODE_ENV==='production'?'; Secure':''));
  if(!process.env.GOOGLE_CLIENT_ID||!process.env.GOOGLE_CLIENT_SECRET||!req.query.code||!req.query.state||!signedState) return googleRedirect(res,'google_failed');
  try {
    const statePayload=jwt.verify(signedState,jwtSecret,{issuer:'creative-engine-2'});
    if(statePayload.purpose!=='google_oauth'||statePayload.state!==String(req.query.state)) return googleRedirect(res,'google_failed');
    const tokenResponse=await fetch('https://oauth2.googleapis.com/token',{
      method:'POST',
      headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({
        code:String(req.query.code),
        client_id:process.env.GOOGLE_CLIENT_ID,
        client_secret:process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri:googleRedirectUri(),
        grant_type:'authorization_code'
      }),
      signal:AbortSignal.timeout(15000)
    });
    const tokenData=await tokenResponse.json();
    if(!tokenResponse.ok||!tokenData.access_token) return googleRedirect(res,'google_failed');
    const profileResponse=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{
      headers:{Authorization:'Bearer '+tokenData.access_token},
      signal:AbortSignal.timeout(10000)
    });
    const profile=await profileResponse.json();
    if(!profileResponse.ok||!profile.email||profile.email_verified!==true) return googleRedirect(res,'google_failed');
    const email=String(profile.email).trim().toLowerCase();
    let userResult=await pool.query('SELECT id,email,display_name AS "displayName",token_version,email_verified_at AS "emailVerifiedAt" FROM ce_users WHERE email=$1',[email]);
    if(userResult.rowCount){
      await pool.query('UPDATE ce_users SET email_verified_at=COALESCE(email_verified_at,NOW()) WHERE id=$1',[userResult.rows[0].id]);
      userResult=await pool.query('SELECT id,email,display_name AS "displayName",token_version,email_verified_at AS "emailVerifiedAt" FROM ce_users WHERE id=$1',[userResult.rows[0].id]);
    } else {
      const randomPassword=await bcrypt.hash(randomUUID()+randomUUID(),12);
      const displayName=String(profile.name||email.split('@')[0]).slice(0,80);
      userResult=await pool.query('INSERT INTO ce_users(id,email,password_hash,display_name,email_verified_at) VALUES($1,$2,$3,$4,NOW()) RETURNING id,email,display_name AS "displayName",token_version,email_verified_at AS "emailVerifiedAt"',[randomUUID(),email,randomPassword,displayName]);
    }
    setSession(res,userResult.rows[0]);
    const base=(process.env.APP_PUBLIC_URL||'http://localhost:3000').replace(/\/$/,'');
    res.redirect(base+'/');
  } catch(error) {
    console.error('Google sign-in failed:',error instanceof Error?error.message:'unknown error');
    googleRedirect(res,'google_failed');
  }
});

app.get('/api/providers/status',auth,(_req,res)=>{
  const groups=[
    {category:'Video generation',providers:[{id:'runway',name:'Runway',configured:!!process.env.RUNWAY_API_KEY,adapterReady:true}]},
    {category:'Voice, music and sound',providers:[{id:'elevenlabs',name:'ElevenLabs',configured:!!process.env.ELEVENLABS_API_KEY,adapterReady:true}]},
    {category:'Image generation',providers:[{id:'gemini-image',name:'Google Gemini',configured:!!process.env.GEMINI_API_KEY,adapterReady:true},{id:'huggingface-image',name:'Hugging Face Inference',configured:!!process.env.HF_TOKEN,adapterReady:true},{id:'image-api',name:'OpenAI-compatible image API',configured:!!(process.env.IMAGE_API_KEY||process.env.OPENAI_API_KEY),adapterReady:true}]},
    {category:'AI planning',providers:[{id:'local-ai',name:'Local Ollama model',configured:!!(process.env.LOCAL_AI_BASE_URL&&process.env.LOCAL_AI_MODEL),adapterReady:true},{id:'ai-compatible',name:process.env.AI_PROVIDER_NAME||'Configured compatible AI provider',configured:!!(process.env.AI_API_KEY&&process.env.AI_BASE_URL&&process.env.AI_MODEL),adapterReady:true},{id:'gemini',name:'Google Gemini',configured:!!process.env.GEMINI_API_KEY,adapterReady:true},{id:'huggingface',name:'Hugging Face Inference',configured:!!process.env.HF_TOKEN,adapterReady:true}]}
  ]; res.json({ok:true,groups,providers:{runway:!!process.env.RUNWAY_API_KEY,elevenlabs:!!process.env.ELEVENLABS_API_KEY,intelligence:!!((process.env.LOCAL_AI_BASE_URL&&process.env.LOCAL_AI_MODEL)||(process.env.AI_API_KEY&&process.env.AI_BASE_URL&&process.env.AI_MODEL)||process.env.GEMINI_API_KEY||process.env.HF_TOKEN),gemini:!!process.env.GEMINI_API_KEY,huggingface:!!process.env.HF_TOKEN,image:!!(process.env.GEMINI_API_KEY||process.env.HF_TOKEN||process.env.IMAGE_API_KEY||process.env.OPENAI_API_KEY)}});
});
app.get('/api/providers/health',auth,async(_req,res)=>{
  const check=async(name,url,headers)=>{if(!process.env[name])return{status:'missing',message:'Key not configured'};try{const r=await fetch(url,{headers,signal:AbortSignal.timeout(10000)});return r.ok?{status:'connected',message:'Read-only check passed'}:{status:r.status===401?'rejected':r.status===429?'rate_limited':'unavailable',message:'Provider returned HTTP '+r.status};}catch{return{status:'unavailable',message:'Provider could not be reached'};}};
  let localAi={status:'missing',message:'Local model not configured'};
  if(process.env.LOCAL_AI_BASE_URL&&process.env.LOCAL_AI_MODEL){
    try{
      const parsed=new URL(process.env.LOCAL_AI_BASE_URL);
      if(parsed.protocol!=='http:'||!['localhost','127.0.0.1','::1'].includes(parsed.hostname))throw new Error('Local AI endpoint must use localhost.');
      const localBase=parsed.toString();const response=await fetch((localBase.endsWith('/')?localBase.slice(0,-1):localBase)+'/models',{signal:AbortSignal.timeout(5000)});
      localAi=response.ok?{status:'connected',message:'Local model server is reachable'}:{status:'unavailable',message:'Local model server returned HTTP '+response.status};
    }catch{localAi={status:'unavailable',message:'Local Ollama server is not reachable on this host'};}
  }
  const [runway,elevenlabs,gemini,huggingface,compatible]=await Promise.all([check('RUNWAY_API_KEY','https://api.dev.runwayml.com/v1/organization',{Authorization:'Bearer '+(process.env.RUNWAY_API_KEY||''),'X-Runway-Version':'2024-11-06'}),check('ELEVENLABS_API_KEY','https://api.elevenlabs.io/v1/user/subscription',{'xi-api-key':process.env.ELEVENLABS_API_KEY||''}),check('GEMINI_API_KEY','https://generativelanguage.googleapis.com/v1beta/models',{'x-goog-api-key':process.env.GEMINI_API_KEY||''}),check('HF_TOKEN','https://huggingface.co/api/whoami-v2',{Authorization:'Bearer '+(process.env.HF_TOKEN||'')}),check('AI_API_KEY',(process.env.AI_BASE_URL||'https://api.xkiro.com/v1').replace(/\/$/,'')+'/models',{Authorization:'Bearer '+(process.env.AI_API_KEY||'')})]); res.json({ok:true,readOnly:true,providers:{runway,elevenlabs,gemini,huggingface,compatible,localAi}});
});



async function ensureWorkspace(userId) {
  const existing = await pool.query('SELECT workspace_id AS "workspaceId" FROM ce_team_members WHERE user_id=$1', [userId]);
  if (existing.rowCount) return existing.rows[0].workspaceId;
  const proposedId = randomUUID();
  await pool.query("INSERT INTO ce_workspaces(id,owner_id,name) VALUES($1,$2,'My workspace') ON CONFLICT(owner_id) DO NOTHING", [proposedId, userId]);
  const workspace = await pool.query('SELECT id FROM ce_workspaces WHERE owner_id=$1', [userId]);
  if (!workspace.rowCount) throw new Error('Could not create a workspace.');
  await pool.query("INSERT INTO ce_team_members(user_id,workspace_id,role) VALUES($1,$2,'owner') ON CONFLICT(user_id) DO NOTHING", [userId, workspace.rows[0].id]);
  const membership = await pool.query('SELECT workspace_id AS "workspaceId" FROM ce_team_members WHERE user_id=$1', [userId]);
  if (!membership.rowCount) throw new Error('Could not create workspace membership.');
  return membership.rows[0].workspaceId;
}
async function teamRole(userId) {
  const r = await pool.query('SELECT role,invited_by,workspace_id AS "workspaceId" FROM ce_team_members WHERE user_id=$1', [userId]);
  return r.rowCount ? r.rows[0] : null;
}
app.get('/api/team', auth, async (req,res) => {
  let role = await teamRole(req.user.id);
  if (!role) {
    const pendingInvite = await pool.query('SELECT id FROM ce_team_invites WHERE email=$1 AND accepted_at IS NULL AND expires_at>NOW() LIMIT 1', [req.user.email.toLowerCase()]);
    if (pendingInvite.rowCount) return res.json({ok:true,role:null,members:[],projects:[],pendingInvite:true});
    await ensureWorkspace(req.user.id);
    role = await teamRole(req.user.id);
  }
  if (!role) return res.json({ok:true,role:null,members:[],projects:[]});
  const [members,projects] = await Promise.all([
    pool.query('SELECT u.id AS "userId",u.display_name AS name,u.email,m.role,ARRAY[]::text[] AS scopes FROM ce_team_members m JOIN ce_users u ON u.id=m.user_id WHERE m.workspace_id=$1 ORDER BY m.joined_at', [role.workspaceId]),
    pool.query('SELECT id,name,description,status,created_at AS "createdAt",updated_at AS "updatedAt" FROM ce_team_projects WHERE workspace_id=$1 ORDER BY updated_at DESC', [role.workspaceId])
  ]);
  res.json({ok:true,role:{role:role.role,scopes:role.role==='owner'||role.role==='admin'?['invite','projects:write']:['projects:write'],source:role.invited_by?'invite':'owner'},members:members.rows,projects:projects.rows});
});
app.post('/api/team/invites', auth, async (req,res) => {
  await ensureWorkspace(req.user.id);
  const role = await teamRole(req.user.id);
  if (!role || !['owner','admin'].includes(role.role)) return res.status(403).json({ok:false,error:'Only workspace owners and admins can invite teammates.'});
  const email = String(req.body?.email||'').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ok:false,error:'Enter a valid email address.'});
  const existing = await pool.query('SELECT user_id FROM ce_team_members m JOIN ce_users u ON u.id=m.user_id WHERE u.email=$1 AND m.workspace_id=$2', [email,role.workspaceId]);
  if (existing.rowCount) return res.status(409).json({ok:false,error:'This person is already a team member.'});
  const pending = await pool.query('SELECT id FROM ce_team_invites WHERE email=$1 AND workspace_id=$2 AND accepted_at IS NULL AND expires_at>NOW()', [email,role.workspaceId]);
  if (pending.rowCount) return res.status(409).json({ok:false,error:'An active invitation already exists for this email.'});
  const code = randomUUID().replace(/-/g,'');
  const id = randomUUID();
  await pool.query("INSERT INTO ce_team_invites(id,workspace_id,email,invite_code,invited_by,expires_at) VALUES($1,$2,$3,$4,$5,NOW()+INTERVAL '7 days')", [id,role.workspaceId,email,code,req.user.id]);
  const base = (process.env.APP_PUBLIC_URL||req.get('origin')||'').replace(/\/$/,'');
  res.status(201).json({ok:true,emailed:false,joinUrl:(base?base+'/':'/')+'?invite='+code});
});
app.post('/api/team/join', auth, async (req,res) => {
  const code = String(req.body?.code||'').trim();
  if (!/^[A-Fa-f0-9]{32}$/.test(code)) return res.status(400).json({ok:false,error:'This invitation code is invalid.'});
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const invite = await client.query('SELECT id,workspace_id AS "workspaceId",email,invited_by AS "invitedBy" FROM ce_team_invites WHERE invite_code=$1 AND accepted_at IS NULL AND expires_at>NOW() FOR UPDATE', [code]);
    if (!invite.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ok:false,error:'This invitation has expired or was already used.'}); }
    if (invite.rows[0].email !== req.user.email.toLowerCase()) { await client.query('ROLLBACK'); return res.status(403).json({ok:false,error:'Sign in with the email address that received this invitation.'}); }
    const existing = await client.query('SELECT workspace_id FROM ce_team_members WHERE user_id=$1 FOR UPDATE', [req.user.id]);
    if (existing.rowCount && existing.rows[0].workspace_id !== invite.rows[0].workspaceId) { await client.query('ROLLBACK'); return res.status(409).json({ok:false,error:'This account already belongs to another workspace. Use a separate account to join this workspace.'}); }
    await client.query("INSERT INTO ce_team_members(user_id,workspace_id,role,invited_by) VALUES($1,$2,'member',$3) ON CONFLICT(user_id) DO NOTHING", [req.user.id,invite.rows[0].workspaceId,invite.rows[0].invitedBy]);
    await client.query('UPDATE ce_team_invites SET accepted_at=NOW() WHERE id=$1', [invite.rows[0].id]);
    await client.query('COMMIT');
    res.json({ok:true,joined:true});
  } catch (e) {
    await client.query('ROLLBACK').catch(()=>{});
    console.error('Team invitation join failed',e);
    res.status(500).json({ok:false,error:'Could not accept this invitation.'});
  } finally { client.release(); }
});
app.post('/api/team/projects', auth, async (req,res) => {
  await ensureWorkspace(req.user.id);
  const role = await teamRole(req.user.id);
  if (!role) return res.status(403).json({ok:false,error:'Team access is required.'});
  const name = String(req.body?.name||'').trim().slice(0,120);
  if (!name) return res.status(400).json({ok:false,error:'A project name is required.'});
  const description = String(req.body?.description||'').trim().slice(0,500);
  const id = randomUUID();
  const r = await pool.query('INSERT INTO ce_team_projects(id,workspace_id,name,description,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$5) RETURNING id,name,description,status,created_at AS "createdAt",updated_at AS "updatedAt"', [id,role.workspaceId,name,description,req.user.id]);
  res.status(201).json({ok:true,project:r.rows[0]});
});
app.put('/api/team/projects/:id', auth, async (req,res) => {
  await ensureWorkspace(req.user.id);
  const role = await teamRole(req.user.id);
  if (!role) return res.status(403).json({ok:false,error:'Team access is required.'});
  const status = String(req.body?.status||'');
  if (!['Planning','In progress','Review','Complete'].includes(status)) return res.status(400).json({ok:false,error:'Choose a valid project status.'});
  const expected = String(req.body?.expectedUpdatedAt||'');
  const r = await pool.query('UPDATE ce_team_projects SET status=$1,updated_by=$2,updated_at=NOW() WHERE id=$3 AND workspace_id=$4 AND updated_at=$5::timestamptz RETURNING id,name,description,status,created_at AS "createdAt",updated_at AS "updatedAt"', [status,req.user.id,req.params.id,role.workspaceId,expected]);
  if (!r.rowCount) {
    const exists = await pool.query('SELECT id FROM ce_team_projects WHERE id=$1 AND workspace_id=$2', [req.params.id,role.workspaceId]);
    return res.status(exists.rowCount?409:404).json({ok:false,error:exists.rowCount?'Another teammate updated this project. Reload it before trying again.':'Shared project not found.'});
  }
  res.json({ok:true,project:r.rows[0]});
});
app.delete('/api/team/projects/:id', auth, async (req,res) => {
  await ensureWorkspace(req.user.id);
  const role = await teamRole(req.user.id);
  if (!role || !['owner','admin'].includes(role.role)) return res.status(403).json({ok:false,error:'Only workspace owners and admins can delete shared projects.'});
  const r = await pool.query('DELETE FROM ce_team_projects WHERE id=$1 AND workspace_id=$2 RETURNING id', [req.params.id,role.workspaceId]);
  if (!r.rowCount) return res.status(404).json({ok:false,error:'Shared project not found.'});
  res.json({ok:true});
});

app.get('/api/billing/status',auth,(_req,res)=>res.json({ok:true,enabled:false,mode:'disabled',testKeysConfigured:false,message:'Billing is disabled in this independent migration build.'}));
app.get('/api/billing/me',auth,(req,res)=>res.json({ok:true,enabled:false,plan:'free',status:'inactive',userId:req.user.id}));
app.get('/api/credits/me',auth,(_req,res)=>res.json({ok:true,enabled:false,balance:0,entries:[]}));
app.post('/api/billing/initialize',auth,(_req,res)=>res.status(503).json({ok:false,error:'Billing is disabled. Creative Engine is not accepting payments in this migration build.'}));
app.post('/api/billing/verify',auth,(_req,res)=>res.status(503).json({ok:false,error:'Payment verification is disabled. No transactions can be applied in this migration build.'}));

app.get('/api/exports/usage',auth,async(req,res)=>{
  const r=await pool.query('SELECT count FROM ce_export_usage WHERE owner_id=$1',[req.user.id]);
  res.json({ok:true,count:r.rowCount?r.rows[0].count:0,watermarkActive:false,premiumActive:false});
});
app.post('/api/exports/sync',auth,async(req,res)=>{
  const count=Math.max(0,Math.min(1000000,Math.floor(Number(req.body?.count)||0)));
  const r=await pool.query('INSERT INTO ce_export_usage(owner_id,count) VALUES($1,$2) ON CONFLICT(owner_id) DO UPDATE SET count=GREATEST(ce_export_usage.count,EXCLUDED.count),updated_at=NOW() RETURNING count',[req.user.id,count]);
  res.json({ok:true,count:r.rows[0].count});
});
app.post('/api/exports/reserve',auth,async(req,res)=>{
  const exportId=String(req.body?.exportId||'');
  if(!/^exp_[A-Za-z0-9_-]{8,100}$/.test(exportId))return res.status(400).json({ok:false,error:'Invalid export reservation ID.'});
  try{
    await pool.query('INSERT INTO ce_export_reservations(id,owner_id) VALUES($1,$2) ON CONFLICT(id) DO NOTHING',[exportId,req.user.id]);
    const r=await pool.query('SELECT count FROM ce_export_usage WHERE owner_id=$1',[req.user.id]);
    res.json({ok:true,count:r.rowCount?r.rows[0].count:0,watermarkActive:false,premiumActive:false});
  }catch(e){console.error(e);res.status(500).json({ok:false,error:'Could not reserve this export.'});}
});
app.post('/api/exports/complete',auth,async(req,res)=>{
  const exportId=String(req.body?.exportId||'');
  if(!/^exp_[A-Za-z0-9_-]{8,100}$/.test(exportId))return res.status(400).json({ok:false,error:'Invalid export receipt ID.'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const reservation=await client.query('SELECT id FROM ce_export_reservations WHERE id=$1 AND owner_id=$2 FOR UPDATE',[exportId,req.user.id]);
    const receipt=await client.query('INSERT INTO ce_export_receipts(id,owner_id) VALUES($1,$2) ON CONFLICT(id) DO NOTHING RETURNING id',[exportId,req.user.id]);
    if(receipt.rowCount&&reservation.rowCount){
      await client.query('INSERT INTO ce_export_usage(owner_id,count) VALUES($1,1) ON CONFLICT(owner_id) DO UPDATE SET count=ce_export_usage.count+1,updated_at=NOW()',[req.user.id]);
    }
    await client.query('DELETE FROM ce_export_reservations WHERE id=$1 AND owner_id=$2',[exportId,req.user.id]);
    const usage=await client.query('SELECT count FROM ce_export_usage WHERE owner_id=$1',[req.user.id]);
    await client.query('COMMIT');
    res.json({ok:true,count:usage.rowCount?usage.rows[0].count:0});
  }catch(e){await client.query('ROLLBACK').catch(()=>{});console.error(e);res.status(500).json({ok:false,error:'Could not record this export.'});}
  finally{client.release();}
});
app.post('/api/exports/release',auth,async(req,res)=>{
  const exportId=String(req.body?.exportId||'');
  if(!/^exp_[A-Za-z0-9_-]{8,100}$/.test(exportId))return res.status(400).json({ok:false,error:'Invalid export reservation ID.'});
  await pool.query('DELETE FROM ce_export_reservations WHERE id=$1 AND owner_id=$2',[exportId,req.user.id]);
  res.json({ok:true});
});

app.get('/api/projects',auth,async(req,res)=>{const r=await pool.query('SELECT id,name,updated_at AS "updatedAt",octet_length(project_data::text) AS "sizeBytes" FROM ce_projects WHERE owner_id=$1 ORDER BY updated_at DESC',[req.user.id]);res.json({ok:true,items:r.rows});});

app.post('/api/projects',auth,async(req,res)=>{
  const name=String(req.body?.name||'Untitled project').trim().slice(0,120);
  const raw=typeof req.body?.projectData==='string'?req.body.projectData:JSON.stringify(req.body?.data||{});
  if(raw.length>4500000)return res.status(413).json({ok:false,error:'Project exceeds the 4.5 MB cloud-save limit.'});
  let data;try{data=JSON.parse(raw);}catch{return res.status(400).json({ok:false,error:'Project data is not valid JSON.'});}
  const projectId=String(req.body?.projectId||''),expected=String(req.body?.expectedUpdatedAt||'');
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    if(projectId){
      const prior=await client.query('SELECT id,name,project_data,updated_at AS "updatedAt" FROM ce_projects WHERE id=$1 AND owner_id=$2 FOR UPDATE',[projectId,req.user.id]);
      if(!prior.rowCount){await client.query('ROLLBACK');return res.status(404).json({ok:false,error:'Project not found.'});}
      if(!expected||new Date(prior.rows[0].updatedAt).getTime()!==new Date(expected).getTime()){await client.query('ROLLBACK');return res.status(409).json({ok:false,error:'A newer save exists. Reopen the latest project before updating.'});}
      const snapshotId=randomUUID();
      await client.query('INSERT INTO ce_project_versions(id,project_id,owner_id,name,project_data,reason) VALUES($1,$2,$3,$4,$5,$6)',[snapshotId,projectId,req.user.id,prior.rows[0].name,prior.rows[0].project_data,'save']);
      const updated=await client.query('UPDATE ce_projects SET name=$1,project_data=$2,updated_at=NOW() WHERE id=$3 AND owner_id=$4 RETURNING id,name,updated_at AS "updatedAt",octet_length(project_data::text) AS "sizeBytes"',[name,data,projectId,req.user.id]);
      await client.query('DELETE FROM ce_project_versions WHERE project_id=$1 AND owner_id=$2 AND id NOT IN (SELECT id FROM ce_project_versions WHERE project_id=$1 AND owner_id=$2 ORDER BY created_at DESC LIMIT 10)',[projectId,req.user.id]);
      await client.query('COMMIT');
      return res.json({ok:true,...updated.rows[0],historySaved:true,cleanupPending:false});
    }
    const id=randomUUID();
    const created=await client.query('INSERT INTO ce_projects(id,owner_id,name,project_data) VALUES($1,$2,$3,$4) RETURNING id,name,updated_at AS "updatedAt",octet_length(project_data::text) AS "sizeBytes"',[id,req.user.id,name,data]);
    await client.query('COMMIT');
    res.status(201).json({ok:true,...created.rows[0],historySaved:true,cleanupPending:false});
  }catch(e){await client.query('ROLLBACK').catch(()=>{});console.error('Project save failed',e);res.status(500).json({ok:false,error:'Could not save this project.'});}
  finally{client.release();}
});
app.get('/api/projects/:id',auth,async(req,res)=>{const r=await pool.query('SELECT id,name,project_data,updated_at AS "updatedAt" FROM ce_projects WHERE id=$1 AND owner_id=$2',[req.params.id,req.user.id]);if(!r.rowCount)return res.status(404).json({ok:false,error:'Project not found.'});res.json({ok:true,id:r.rows[0].id,name:r.rows[0].name,updatedAt:r.rows[0].updatedAt,projectData:JSON.stringify(r.rows[0].project_data)});});
app.get('/api/projects/:id/versions',auth,async(req,res)=>{
  const owner=await pool.query('SELECT id FROM ce_projects WHERE id=$1 AND owner_id=$2',[req.params.id,req.user.id]);
  if(!owner.rowCount)return res.status(404).json({ok:false,error:'Project not found.'});
  const result=await pool.query('SELECT id,name,created_at AS "createdAt",octet_length(project_data::text) AS "sizeBytes",reason,true AS available FROM ce_project_versions WHERE project_id=$1 AND owner_id=$2 ORDER BY created_at DESC LIMIT 10',[req.params.id,req.user.id]);
  res.json({ok:true,items:result.rows});
});
app.post('/api/projects/:id/versions/:versionId/restore',auth,async(req,res)=>{
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const current=await client.query('SELECT id,name,project_data FROM ce_projects WHERE id=$1 AND owner_id=$2 FOR UPDATE',[req.params.id,req.user.id]);
    if(!current.rowCount){await client.query('ROLLBACK');return res.status(404).json({ok:false,error:'Project not found.'});}
    const version=await client.query('SELECT id,name,project_data FROM ce_project_versions WHERE id=$1 AND project_id=$2 AND owner_id=$3',[req.params.versionId,req.params.id,req.user.id]);
    if(!version.rowCount){await client.query('ROLLBACK');return res.status(404).json({ok:false,error:'This recovery version is unavailable.'});}
    await client.query('INSERT INTO ce_project_versions(id,project_id,owner_id,name,project_data,reason) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),req.params.id,req.user.id,current.rows[0].name,current.rows[0].project_data,'restore']);
    await client.query('UPDATE ce_projects SET name=$1,project_data=$2,updated_at=NOW() WHERE id=$3 AND owner_id=$4',[version.rows[0].name,version.rows[0].project_data,req.params.id,req.user.id]);
    await client.query('DELETE FROM ce_project_versions WHERE project_id=$1 AND owner_id=$2 AND id NOT IN (SELECT id FROM ce_project_versions WHERE project_id=$1 AND owner_id=$2 ORDER BY created_at DESC LIMIT 10)',[req.params.id,req.user.id]);
    await client.query('COMMIT');
    res.json({ok:true,historySaved:true,cleanupPending:false});
  }catch(e){await client.query('ROLLBACK').catch(()=>{});console.error('Project restore failed',e);res.status(500).json({ok:false,error:'Could not restore this project version.'});}
  finally{client.release();}
});
app.delete('/api/projects/:id',auth,async(req,res)=>{const r=await pool.query('DELETE FROM ce_projects WHERE id=$1 AND owner_id=$2 RETURNING id',[req.params.id,req.user.id]);if(!r.rowCount)return res.status(404).json({ok:false,error:'Project not found.'});res.json({ok:true});});


async function runCompatibleAI(messages, maxTokens = 1800) {
  if(process.env.LOCAL_AI_BASE_URL&&process.env.LOCAL_AI_MODEL){
    try{
      const parsed=new URL(process.env.LOCAL_AI_BASE_URL);
      if(parsed.protocol!=='http:'||!['localhost','127.0.0.1','::1'].includes(parsed.hostname))throw new Error('Local AI endpoint must use localhost.');
      const localBase=parsed.toString();const response=await fetch((localBase.endsWith('/')?localBase.slice(0,-1):localBase)+'/chat/completions',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({model:process.env.LOCAL_AI_MODEL,messages,temperature:0.25,max_tokens:maxTokens}),
        signal:AbortSignal.timeout(120000)
      });
      const data=await response.json();
      if(!response.ok)throw new Error('Local Ollama returned HTTP '+response.status+'.');
      const answer=data.choices?.[0]?.message?.content;
      if(typeof answer!=='string'||!answer.trim())throw new Error('Local model returned no answer.');
      return answer.trim();
    }catch(error){
      const cloudFallbackAvailable=!!((process.env.AI_API_KEY&&process.env.AI_BASE_URL&&process.env.AI_MODEL)||process.env.GEMINI_API_KEY||process.env.HF_TOKEN);
      if(!cloudFallbackAvailable)throw new Error('Local Ollama is not available. Start Ollama on this server and make sure the configured model is installed.');
      console.warn('Local Ollama unavailable; trying a configured cloud AI fallback.');
    }
  }
  if (process.env.AI_API_KEY && process.env.AI_BASE_URL && process.env.AI_MODEL) {
    const response = await fetch(process.env.AI_BASE_URL.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.AI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: process.env.AI_MODEL, messages, temperature: 0.25, max_tokens: maxTokens }),
      signal: AbortSignal.timeout(60000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error('Configured compatible AI provider returned HTTP ' + response.status + '.');
    const answer = data.choices?.[0]?.message?.content;
    if (typeof answer !== 'string' || !answer.trim()) throw new Error('AI provider returned no answer.');
    return answer.trim();
  }
  if (process.env.GEMINI_API_KEY) {
    const system = messages.find(m => m.role === 'system')?.content;
    const contents = messages.filter(m => m.role !== 'system').map(message => {
      const parts = [];
      if (typeof message.content === 'string') parts.push({ text: message.content });
      else if (Array.isArray(message.content)) {
        for (const part of message.content) {
          if (part.type === 'text' && typeof part.text === 'string') parts.push({ text: part.text });
          if (part.type === 'image_url' && typeof part.image_url?.url === 'string') {
            const match = part.image_url.url.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
            if (match) parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
          }
        }
      }
      return { role: message.role === 'assistant' ? 'model' : 'user', parts };
    }).filter(item => item.parts.length);
    const model = process.env.GEMINI_TEXT_MODEL || 'gemini-2.5-flash';
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
      method: 'POST',
      headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        contents,
        generationConfig: { temperature: 0.25, maxOutputTokens: maxTokens },
      }),
      signal: AbortSignal.timeout(60000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error('Gemini returned HTTP ' + response.status + '.');
    const answer = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
    if (!answer) throw new Error('Gemini returned no text response.');
    return answer;
  }
  if (process.env.HF_TOKEN) {
    const hasImages = messages.some(m => Array.isArray(m.content) && m.content.some(part => part.type === 'image_url'));
    const client = new InferenceClient(process.env.HF_TOKEN);
    const result = await client.chatCompletion({
      provider: 'auto',
      model: hasImages ? (process.env.HF_VISION_MODEL || 'Qwen/Qwen2.5-VL-7B-Instruct') : (process.env.HF_CHAT_MODEL || 'meta-llama/Llama-3.1-8B-Instruct'),
      messages,
      max_tokens: maxTokens,
      temperature: 0.25,
    });
    const content = result.choices?.[0]?.message?.content;
    const answer = typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part.text || '').join('') : '';
    if (!answer.trim()) throw new Error('Hugging Face returned no text response.');
    return answer.trim();
  }
  throw new Error('Configure the Xkiro-compatible API, Gemini API, or Hugging Face Inference Providers in the host secrets.');
}

app.post('/api/providers/learn',auth,async(req,res)=>{
  const providerName=String(req.body?.providerName||'Provider').trim().slice(0,80);
  const docsUrl=String(req.body?.docsUrl||'').trim();
  let parsed;
  try{parsed=new URL(docsUrl);}catch{return res.status(400).json({ok:false,error:'Enter a valid official HTTPS documentation URL.'});}
  const allowedHosts=['docs.dev.runwayml.com','runwayml.com','elevenlabs.io','docs.elevenlabs.io','platform.openai.com','developers.deepseek.com','api.xkiro.com','docs.xkiro.com','ai.google.dev','docs.anthropic.com'];
  const hostAllowed=allowedHosts.some(host=>parsed.hostname===host||parsed.hostname.endsWith('.'+host));
  if(parsed.protocol!=='https:'||!hostAllowed||parsed.username||parsed.password||parsed.port)return res.status(400).json({ok:false,error:'For safety, the API learner only reads official documentation hosts over HTTPS.'});
  try{
    const response=await fetch(parsed.toString(),{headers:{Accept:'text/html,text/plain,application/json'},redirect:'manual',signal:AbortSignal.timeout(15000)});
    if(!response.ok)return res.status(502).json({ok:false,error:'Documentation page returned HTTP '+response.status+'.'});
    const type=response.headers.get('content-type')||'';if(!/(text\/html|text\/plain|application\/json)/i.test(type))return res.status(415).json({ok:false,error:'That URL did not return readable documentation text.'});
    const declared=Number(response.headers.get('content-length')||0);if(declared>1500000)return res.status(413).json({ok:false,error:'Documentation page is too large to study in one request.'});
    let source=await response.text();if(source.length>1500000)source=source.slice(0,1500000);
    if(/html/i.test(type))source=source.replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/\s+/g,' ');
    source=source.trim();if(source.length<120)return res.status(422).json({ok:false,error:'Not enough readable documentation text was found on that page.'});
    const profile=await runCompatibleAI([{role:'system',content:'You are a cautious API integration researcher. Summarize only what the supplied official documentation supports. Include authentication method, key endpoints, request fields, response fields, media constraints, rate limits, and integration cautions. Distinguish documented facts from anything unknown. Do not invent API endpoints or claim code was installed.'},{role:'user',content:'Provider: '+providerName+'\nDocumentation URL: '+parsed.toString()+'\nDocumentation text:\n'+source.slice(0,120000)}],2200);
    const jobId=randomUUID();await pool.query('INSERT INTO ce_jobs(id,owner_id,kind,status,input_data,output_data) VALUES($1,$2,$3,$4,$5,$6)',[jobId,req.user.id,'provider_documentation','completed',{providerName,docsUrl:parsed.toString()},{profile}]);
    res.json({ok:true,profile,jobId});
  }catch(e){console.error('Provider documentation study failed',e);res.status(502).json({ok:false,error:e.message||'Could not study this documentation page.'});}
});

app.post('/api/intelligence/storyboard',auth,async(req,res)=>{
  const prompt=String(req.body?.prompt||'').trim().slice(0,3000); if(!prompt)return res.status(400).json({ok:false,error:'A storyboard prompt is required.'});
  try { const answer=await runCompatibleAI([{role:'system',content:'Create a concise, practical storyboard with numbered scenes, shot type, visual action, camera movement, narration and sound notes. Do not claim anything has been rendered.'},{role:'user',content:prompt}]);res.json({ok:true,answer,jobId:randomUUID()}); }
  catch(e){res.status(502).json({ok:false,error:e.message||'Storyboard generation failed.'});}
});
app.post('/api/intelligence/captions',auth,async(req,res)=>{
  const prompt=String(req.body?.prompt||'').trim().slice(0,3000);if(!prompt)return res.status(400).json({ok:false,error:'Caption text is required.'});
  try {const answer=await runCompatibleAI([{role:'system',content:'Write accurate, engaging social-video captions from the supplied script. Do not invent claims, names or facts. Return caption options and relevant hashtags.'},{role:'user',content:prompt}]);res.json({ok:true,answer,jobId:randomUUID()});}
  catch(e){res.status(502).json({ok:false,error:e.message||'Caption drafting failed.'});}
});
app.post('/api/dimension/scene-plan',auth,async(req,res)=>{
  const prompt=String(req.body?.prompt||'').trim().slice(0,3000);if(!prompt)return res.status(400).json({ok:false,error:'A scene description is required.'});
  try {const scene=await runCompatibleAI([{role:'system',content:'Create a structured 3D scene specification with environment, objects, dimensions, materials, lighting, camera and render notes. This is a written plan only, not a rendered 3D asset.'},{role:'user',content:prompt}]);res.json({ok:true,scene,jobId:randomUUID()});}
  catch(e){res.status(502).json({ok:false,error:e.message||'3D scene planning failed.'});}
});

app.post('/api/motion/auto-edit-plan',auth,async(req,res)=>{
  const instruction=String(req.body?.instruction||'').trim().slice(0,2000);
  const rawClips=Array.isArray(req.body?.clips)?req.body.clips.slice(0,40):[];
  const rawFrames=Array.isArray(req.body?.frames)?req.body.frames.slice(0,5):[];
  if(!instruction)return res.status(400).json({ok:false,error:'Describe the edit you want.'});
  if(!rawClips.length)return res.status(400).json({ok:false,error:'Import at least one video clip before using Auto Edit.'});
  const clips=rawClips.map((v,i)=>({id:typeof v?.id==='string'?v.id.slice(0,100):'',name:typeof v?.name==='string'?v.name.slice(0,120):'Clip '+(i+1),sourceStart:Number(v?.sourceStart),sourceEnd:Number(v?.sourceEnd)}));
  if(clips.some(c=>!c.id||!Number.isFinite(c.sourceStart)||!Number.isFinite(c.sourceEnd)||c.sourceStart<0||c.sourceEnd<=c.sourceStart)||new Set(clips.map(c=>c.id)).size!==clips.length)return res.status(400).json({ok:false,error:'One or more clips have invalid or duplicate timing.'});
  if(!rawFrames.length)return res.status(400).json({ok:false,error:'Auto Edit needs at least one decoded video frame.'});
  const seen=new Set();let total=0;const content=[{type:'text',text:'Instruction: '+instruction+'\nAvailable clips and source ranges: '+JSON.stringify(clips)+'\nInspect the supplied representative still frames and return a conservative, editable timeline plan. Include each source clip exactly once.'}];
  for(const frame of rawFrames){
    const id=typeof frame?.clipId==='string'?frame.clipId:'',data=typeof frame?.imageDataUrl==='string'?frame.imageDataUrl:'';
    const match=data.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if(!clips.some(c=>c.id===id)||seen.has(id)||!match)return res.status(400).json({ok:false,error:'A video frame was missing, duplicated or invalid.'});
    const bytes=Buffer.from(match[2],'base64');total+=bytes.length;if(bytes.length>2*1024*1024||total>6*1024*1024)return res.status(413).json({ok:false,error:'Visual samples are too large. Try fewer or shorter clips.'});
    content.push({type:'image_url',image_url:{url:data,detail:'low'}});seen.add(id);
  }
  try{
    const raw=await runCompatibleAI([
      {role:'system',content:'You are Creative Engine visual edit planner. Inspect only visible information in the supplied representative still frames. Do not infer audio, dialogue, unseen action or clip content. Return ONLY valid JSON with title, summary, filter, speed, clips, warnings and visualNotes. clips must include every supplied clip ID exactly once with sourceStart and sourceEnd inside its supplied range. filter must be original, cinematic, mono, vintage or dream. visualNotes contains id and a short evidence-based note.'},
      {role:'user',content}
    ],1800);
    const cleaned=raw.replace(/^\s*```(?:json)?\s*/i,'').replace(/\s*```\s*$/,'');
    const candidate=JSON.parse(cleaned),byId=new Map(clips.map(c=>[c.id,c])),used=new Set(),planned=[];let cursor=0;
    for(const v of (Array.isArray(candidate.clips)?candidate.clips:[])){
      const source=byId.get(String(v?.id||''));if(!source||used.has(source.id))continue;
      const requestedStart=Number(v.sourceStart),requestedEnd=Number(v.sourceEnd);
      const sourceStart=Math.max(source.sourceStart,Math.min(source.sourceEnd-0.25,Number.isFinite(requestedStart)?requestedStart:source.sourceStart));
      const sourceEnd=Math.max(sourceStart+0.25,Math.min(source.sourceEnd,Number.isFinite(requestedEnd)?requestedEnd:source.sourceEnd));
      planned.push({id:source.id,sourceStart,sourceEnd,timelineStart:cursor});used.add(source.id);cursor+=sourceEnd-sourceStart;
    }
    if(planned.length!==clips.length)throw new Error('The visual model did not safely include every clip. Try a simpler instruction or a vision-capable model.');
    const filters=['original','cinematic','mono','vintage','dream'];
    const plan={title:String(candidate.title||'Suggested edit').slice(0,100),summary:String(candidate.summary||'Review this editable timeline plan.').slice(0,500),filter:filters.includes(candidate.filter)?candidate.filter:'original',speed:Math.max(0.5,Math.min(1.5,Number.isFinite(Number(candidate.speed))?Number(candidate.speed):1)),clips:planned,warnings:Array.isArray(candidate.warnings)?candidate.warnings.filter(x=>typeof x==='string').slice(0,5):[],visualNotes:Array.isArray(candidate.visualNotes)?candidate.visualNotes.filter(x=>x&&byId.has(x.id)).map(x=>({id:x.id,note:String(x.note||'').slice(0,250)})).slice(0,5):[]};
    const jobId=randomUUID();await pool.query('INSERT INTO ce_jobs(id,owner_id,kind,status,input_data,output_data) VALUES($1,$2,$3,$4,$5,$6)',[jobId,req.user.id,'auto_edit_plan','planned',{instruction,clips},{plan}]);
    res.json({ok:true,jobId,plan});
  }catch(e){console.error('Auto Edit plan failed',e);res.status(502).json({ok:false,error:e.message||'Auto Edit could not inspect these frames. Check whether the configured AI model supports image input.'});}
});

app.post('/api/intelligence/editor-command',auth,async(req,res)=>{
  const instruction=String(req.body?.instruction||'').trim().slice(0,2000);const context=req.body?.context&&typeof req.body.context==='object'?req.body.context:{};
  if(!instruction)return res.status(400).json({ok:false,error:'Tell the AI what you want changed.'});
  const allowed=['split_clip','delete_clip','remove_photo_overlay','set_title','enable_title','set_clip_volume','set_music_volume','set_speed','set_filter','add_sound_effect','move_clip','trim_start','trim_end'];
  try {
    const raw=await runCompatibleAI([{role:'system',content:'You are the Creative Engine timeline assistant. Return ONLY valid JSON with keys actions and reply. actions must contain zero or one object with action and optional value. Allowed actions: '+allowed.join(', ')+'. Use only a clearly requested action supported by the supplied context. Never invent clip IDs. If unclear, return actions:[] and ask a short clarification in reply. Do not claim an action was applied.'},{role:'user',content:'Editor context: '+JSON.stringify(context).slice(0,3500)+'\nUser instruction: '+instruction}],1000);
    const cleaned=raw.replace(/^\s*```(?:json)?\s*/i,'').replace(/\s*```\s*$/,'');
    const parsed=JSON.parse(cleaned);const actions=Array.isArray(parsed.actions)?parsed.actions.slice(0,1):[];
    const safe=actions.filter(x=>x&&allowed.includes(x.action)).map(x=>({action:x.action,...(['string','number'].includes(typeof x.value)?{value:x.value}:{})}));
    res.json({ok:true,actions:safe,reply:typeof parsed.reply==='string'?parsed.reply.slice(0,500):'I reviewed your editing request.'});
  } catch(e){res.status(502).json({ok:false,error:e.message||'The AI editor could not respond.'});}
});


app.post('/api/intelligence/plan',auth,async(req,res)=>{
  const prompt=String(req.body?.prompt||'').trim().slice(0,12000);if(!prompt)return res.status(400).json({ok:false,error:'A prompt is required.'});
  try{
    const answer=await runCompatibleAI([{role:'system',content:'You are Creative Engine 2, a practical creative-production assistant. Return clear sections: understanding, steps, assets_needed, risks and next_action. Be accurate and honest about tools that are not connected. Never claim a video or 3D render was created unless a connected engine actually created it.'},{role:'user',content:prompt}],1800);
    const jobId=randomUUID();await pool.query('INSERT INTO ce_jobs(id,owner_id,kind,status,input_data,output_data) VALUES($1,$2,$3,$4,$5,$6)',[jobId,req.user.id,'intelligence_plan','completed',{prompt},{answer}]);
    res.json({ok:true,jobId,answer});
  }catch(e){console.error('Intelligence plan failed',e);res.status(502).json({ok:false,error:e.message||'The AI planning service is unavailable.'});}
});
function formatSrtTime(seconds) {
  const safe=Math.max(0,seconds),hours=Math.floor(safe/3600),minutes=Math.floor((safe%3600)/60),whole=Math.floor(safe%60),ms=Math.floor((safe-Math.floor(safe))*1000);
  return String(hours).padStart(2,'0')+':'+String(minutes).padStart(2,'0')+':'+String(whole).padStart(2,'0')+','+String(ms).padStart(3,'0');
}
app.post('/api/providers/elevenlabs/transcribe',auth,async(req,res)=>{
  if(!process.env.ELEVENLABS_API_KEY)return res.status(503).json({ok:false,error:'ElevenLabs is not configured.'});
  const dataUrl=String(req.body?.dataUrl||''),filename=String(req.body?.filename||'selected-video.mp4').replace(/[^A-Za-z0-9._-]/g,'_').slice(0,120);
  const match=dataUrl.match(/^data:([A-Za-z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)$/);
  if(!match)return res.status(400).json({ok:false,error:'The selected media could not be read.'});
  const bytes=Buffer.from(match[2],'base64');if(!bytes.length||bytes.length>6*1024*1024)return res.status(413).json({ok:false,error:'Choose a media file no larger than 6 MB.'});
  try{
    const form=new FormData();form.append('file',new Blob([bytes],{type:match[1]}),filename);form.append('model_id','scribe_v3');form.append('timestamps_granularity','word');form.append('diarize','true');form.append('tag_audio_events','true');
    const r=await fetch('https://api.elevenlabs.io/v1/speech-to-text',{method:'POST',headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY},body:form,signal:AbortSignal.timeout(45000)});
    const result=await r.json();if(!r.ok)return res.status(r.status===429?429:502).json({ok:false,error:r.status===429?'ElevenLabs transcription is rate-limited.':'ElevenLabs could not transcribe this file.'});
    const cues=[];let group=[];
    const flush=()=>{if(!group.length)return;const speaker=group[0].speaker;const caption=group.map(w=>w.text).join(' ').replace(/\s+([,.!?;:])/g,'$1').trim();cues.push({start:group[0].start,end:Math.max(group[0].end,group[group.length-1].end),text:(speaker?'Speaker '+(Number(String(speaker).replace(/\D/g,''))+1)+': ':'')+caption});group=[];};
    for(const word of (Array.isArray(result.words)?result.words:[])){const start=Number(word.start),end=Number(word.end),text=typeof word.text==='string'?word.text.trim():'';if(!text||!Number.isFinite(start)||!Number.isFinite(end)||end<=start)continue;if(word.type==='audio_event'){flush();cues.push({start,end,text:'['+text.replace(/[\[\]]/g,'').slice(0,80)+']'});continue;}if(word.type!=='word')continue;const speaker=typeof word.speaker_id==='string'?word.speaker_id:undefined;const last=group[group.length-1];const split=group.length>0&&(group.length>=7||start-group[0].start>=3.5||/[.!?]$/.test(last.text)||(speaker&&group[0].speaker&&speaker!==group[0].speaker));if(split)flush();group.push({text,start,end,speaker});}
    flush();if(!cues.length)return res.status(422).json({ok:false,error:'The provider returned no timestamped words.'});
    const srt=cues.map((cue,i)=>(i+1)+'\n'+formatSrtTime(cue.start)+' --> '+formatSrtTime(cue.end)+'\n'+cue.text).join('\n\n');
    res.json({ok:true,srt,transcript:result.text||'',languageCode:result.language_code||'',cueCount:cues.length,model:'scribe_v3'});
  }catch(e){console.error(e);res.status(502).json({ok:false,error:'Timed captions could not be created. Check your ElevenLabs connection.'});}
});



app.post('/api/vision/generate',auth,async(req,res)=>{
  const prompt=String(req.body?.prompt||'').trim().slice(0,3000);if(!prompt)return res.status(400).json({ok:false,error:'An image prompt is required.'});
  try{
    let bytes,mimeType='image/png',provider='unknown';
    if(process.env.GEMINI_API_KEY){
      const model=process.env.GEMINI_IMAGE_MODEL||'gemini-3.1-flash-image';
      const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent',{
        method:'POST',headers:{'x-goog-api-key':process.env.GEMINI_API_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({contents:[{role:'user',parts:[{text:prompt}]}],generationConfig:{responseModalities:['TEXT','IMAGE'],imageConfig:{aspectRatio:'1:1'}}}),
        signal:AbortSignal.timeout(120000)
      });
      const data=await r.json();if(!r.ok)return res.status(502).json({ok:false,error:'Gemini image generation returned HTTP '+r.status+'.'});
      const part=(data.candidates?.[0]?.content?.parts||[]).find(p=>p.inlineData?.data);
      if(!part)return res.status(502).json({ok:false,error:'Gemini returned no generated image. Try a simpler prompt or another image model.'});
      bytes=Buffer.from(part.inlineData.data,'base64');mimeType=part.inlineData.mimeType||'image/png';provider='Google Gemini';
    }else if(process.env.HF_TOKEN){
      const client=new InferenceClient(process.env.HF_TOKEN);
      const blob=await client.textToImage({provider:'auto',model:process.env.HF_IMAGE_MODEL||'black-forest-labs/FLUX.1-dev',inputs:prompt});
      bytes=Buffer.from(await blob.arrayBuffer());mimeType=blob.type||'image/png';provider='Hugging Face Inference Providers';
    }else if(process.env.IMAGE_API_KEY||process.env.OPENAI_API_KEY){
      const key=process.env.IMAGE_API_KEY||process.env.OPENAI_API_KEY,base=(process.env.IMAGE_API_BASE_URL||'https://api.openai.com/v1').replace(/\/$/,'');
      const r=await fetch(base+'/images/generations',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model:process.env.IMAGE_MODEL||'gpt-image-1',prompt,size:'1024x1024',n:1}),signal:AbortSignal.timeout(120000)});
      const data=await r.json();if(!r.ok)return res.status(502).json({ok:false,error:'Image provider returned HTTP '+r.status+'.'});
      const item=data.data?.[0];
      if(item?.b64_json)bytes=Buffer.from(item.b64_json,'base64');
      else if(item?.url){const media=await fetch(item.url,{signal:AbortSignal.timeout(45000)});if(!media.ok)throw new Error('Generated image could not be downloaded.');bytes=Buffer.from(await media.arrayBuffer());}
      else return res.status(502).json({ok:false,error:'Image provider returned no image asset.'});
      provider='OpenAI-compatible image API';
    }else return res.status(503).json({ok:false,error:'Configure Gemini, Hugging Face Inference Providers, or an OpenAI-compatible image API in the host secrets.'});
    if(!bytes?.length||bytes.length>25000000)return res.status(413).json({ok:false,error:'Generated image exceeds the 25 MB limit.'});
    const extension=mimeType.includes('jpeg')||mimeType.includes('jpg')?'jpg':mimeType.includes('webp')?'webp':'png';
    await mkdir(mediaDir,{recursive:true});const filename='image-'+randomUUID()+'.'+extension;await writeFile(path.join(mediaDir,filename),bytes,{flag:'wx'});
    const jobId=randomUUID();await pool.query('INSERT INTO ce_jobs(id,owner_id,kind,status,input_data,output_data) VALUES($1,$2,$3,$4,$5,$6)',[jobId,req.user.id,'image_generation','completed',{prompt},{provider,imageUrl:'/media/'+filename,mimeType}]);
    res.json({ok:true,imageUrl:'/media/'+filename,mimeType,jobId,provider});
  }catch(e){console.error('Image generation failed',e);res.status(502).json({ok:false,error:e.message||'Image generation failed.'});}
});

app.get('/api/providers/elevenlabs/voices',auth,async(_req,res)=>{if(!process.env.ELEVENLABS_API_KEY)return res.status(503).json({ok:false,error:'ElevenLabs is not configured.'});const r=await fetch('https://api.elevenlabs.io/v1/voices',{headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY},signal:AbortSignal.timeout(20000)});const data=await r.json();res.status(r.status).json(r.ok?{ok:true,voices:data.voices||[]}: {ok:false,error:'ElevenLabs could not return voices.'});});
async function elevenAudio(req,res,kind){
  if(!process.env.ELEVENLABS_API_KEY)return res.status(503).json({ok:false,error:'ElevenLabs is not configured.'});
  const prompt=String(req.body?.text||req.body?.prompt||'').trim().slice(0,5000);if(!prompt)return res.status(400).json({ok:false,error:'A description or text is required.'});
  let url,body;
  if(kind==='speech'){const voice=String(req.body?.voiceId||'');if(!/^[A-Za-z0-9_-]{2,80}$/.test(voice))return res.status(400).json({ok:false,error:'A valid voice ID is required.'});url='https://api.elevenlabs.io/v1/text-to-speech/'+encodeURIComponent(voice)+'?output_format=mp3_44100_128';body={text:prompt,model_id:'eleven_multilingual_v2'};}
  else if(kind==='sound'){url='https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128';body={text:prompt,duration_seconds:Math.min(22,Math.max(0.5,Number(req.body?.durationSeconds||5))),model_id:'eleven_text_to_sound_v3'};}
  else {url='https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128';body={prompt,music_length_ms:Math.min(120000,Math.max(3000,Number(req.body?.durationSeconds||30)*1000)),model_id:'music_v2_5',force_instrumental:req.body?.instrumental!==false};}
  const r=await fetch(url,{method:'POST',headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY,'Content-Type':'application/json',Accept:'audio/mpeg'},body:JSON.stringify(body),signal:AbortSignal.timeout(120000)});if(!r.ok)return res.status(502).json({ok:false,error:'ElevenLabs returned HTTP '+r.status+'.'});const bytes=Buffer.from(await r.arrayBuffer());await mkdir(mediaDir,{recursive:true});const filename='ce-'+randomUUID()+'.mp3';await writeFile(path.join(mediaDir,filename),bytes,{flag:'wx'});res.json({ok:true,audioUrl:'/media/'+filename,filename,provider:'ElevenLabs',jobId:randomUUID()});
}
app.post('/api/providers/elevenlabs/speech',auth,(req,res)=>elevenAudio(req,res,'speech'));
app.post('/api/providers/elevenlabs/sound-effects',auth,(req,res)=>elevenAudio(req,res,'sound'));
app.post('/api/providers/elevenlabs/music',auth,(req,res)=>elevenAudio(req,res,'music'));


app.post('/api/motion/generate',auth,async(req,res)=>{
  if(!process.env.RUNWAY_API_KEY)return res.status(503).json({ok:false,message:'Runway is not configured.'});
  const prompt=String(req.body?.prompt||'').trim().slice(0,1800),duration=Number(req.body?.durationSeconds||5);
  if(!prompt)return res.status(400).json({ok:false,message:'A video prompt is required.'});
  if(!Number.isFinite(duration)||duration<4||duration>30)return res.status(400).json({ok:false,message:'Choose a duration from 4 to 30 seconds.'});
  try {
    const r=await fetch('https://api.dev.runwayml.com/v1/text_to_video',{method:'POST',headers:{Authorization:'Bearer '+process.env.RUNWAY_API_KEY,'X-Runway-Version':'2024-11-06','Content-Type':'application/json'},body:JSON.stringify({model:'seedance2_5',promptText:prompt,duration,ratio:'1280:720'}),signal:AbortSignal.timeout(45000)});
    const data=await r.json();if(!r.ok)return res.status(r.status===429?429:502).json({ok:false,message:r.status===429?'Runway is busy or rate-limited. Wait before trying again.':'Runway could not accept this video request.'});
    const taskId=data.id||data.taskId;if(!taskId)return res.status(502).json({ok:false,message:'Runway did not return a task ID.'});
    const jobId=randomUUID();await pool.query('INSERT INTO ce_jobs(id,owner_id,kind,status,input_data,output_data) VALUES($1,$2,$3,$4,$5,$6)',[jobId,req.user.id,'runway_video','processing',{prompt,durationSeconds:duration},{taskId}]);
    res.json({ok:true,jobId,taskId,status:'processing',provider:'Runway'});
  } catch(e){console.error(e);res.status(502).json({ok:false,message:'Runway could not start the video task. No automatic retry was sent.'});}
});
app.post('/api/motion/image-to-video',auth,async(req,res)=>{
  if(!process.env.RUNWAY_API_KEY)return res.status(503).json({ok:false,message:'Runway is not configured.'});
  const prompt=String(req.body?.prompt||'').trim().slice(0,1000),imageDataUrl=String(req.body?.imageDataUrl||''),filename=String(req.body?.filename||'source-image').replace(/[^A-Za-z0-9._-]/g,'_').slice(0,120),duration=Number(req.body?.durationSeconds||5);
  if(!prompt)return res.status(400).json({ok:false,message:'Describe how the image should move.'});
  if(!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(imageDataUrl)||imageDataUrl.length>7000000)return res.status(400).json({ok:false,message:'Choose a PNG, JPEG or WebP image no larger than 5 MB.'});
  if(![5,10].includes(duration))return res.status(400).json({ok:false,message:'Image-to-video supports 5- or 10-second clips.'});
  try{
    const r=await fetch('https://api.dev.runwayml.com/v1/image_to_video',{method:'POST',headers:{Authorization:'Bearer '+process.env.RUNWAY_API_KEY,'X-Runway-Version':'2024-11-06','Content-Type':'application/json'},body:JSON.stringify({model:'seedance2_5',promptImage:imageDataUrl,promptText:prompt,duration}),signal:AbortSignal.timeout(45000)});
    const data=await r.json();if(!r.ok)return res.status(r.status===429?429:502).json({ok:false,message:r.status===429?'Runway is busy or rate-limited.':'Runway could not accept this image-to-video request.'});
    const taskId=data.id||data.taskId;if(!taskId)return res.status(502).json({ok:false,message:'Runway did not return a task ID.'});
    const jobId=randomUUID();await pool.query('INSERT INTO ce_jobs(id,owner_id,kind,status,input_data,output_data) VALUES($1,$2,$3,$4,$5,$6)',[jobId,req.user.id,'runway_video','processing',{mode:'image-to-video',prompt,durationSeconds:duration,sourceImageName:filename},{taskId}]);
    res.json({ok:true,jobId,taskId,status:'processing',provider:'Runway',mode:'image-to-video'});
  }catch(e){console.error(e);res.status(502).json({ok:false,message:'Runway could not start the image-to-video task. No automatic retry was sent.'});}
});
app.get('/api/motion/task/:taskId',auth,async(req,res)=>{
  if(!process.env.RUNWAY_API_KEY)return res.status(503).json({ok:false,message:'Runway is not configured.'});
  const taskId=String(req.params.taskId||'');if(!/^[A-Za-z0-9_-]{8,120}$/.test(taskId))return res.status(400).json({ok:false,message:'Invalid video task ID.'});
  try{
    const job=await pool.query("SELECT id,status,output_data FROM ce_jobs WHERE owner_id=$1 AND kind='runway_video' AND output_data->>'taskId'=$2 ORDER BY created_at DESC LIMIT 1",[req.user.id,taskId]);
    if(!job.rowCount)return res.status(404).json({ok:false,message:'Video task was not found for this account.'});
    const prior=job.rows[0].output_data||{};
    if(prior.mediaUrl)return res.json({ok:true,status:'completed',videoUrl:prior.mediaUrl,filename:prior.filename||'creative-engine-generated-video.mp4'});
    const r=await fetch('https://api.dev.runwayml.com/v1/tasks/'+encodeURIComponent(taskId),{headers:{Authorization:'Bearer '+process.env.RUNWAY_API_KEY,'X-Runway-Version':'2024-11-06'},signal:AbortSignal.timeout(20000)});
    const data=await r.json();if(!r.ok)return res.status(r.status===429?429:502).json({ok:false,message:'Could not retrieve the Runway task status.'});
    const status=String(data.status||'UNKNOWN').toUpperCase();
    if(status==='FAILED'||status==='CANCELED'||status==='CANCELLED'){const message=String(data.failure||'Runway did not complete this video task.').slice(0,300);await pool.query("UPDATE ce_jobs SET status='failed',output_data=$1 WHERE id=$2",[ {...prior,taskStatus:'failed',failure:message},job.rows[0].id]);return res.json({ok:true,status:'failed',message});}
    if(status!=='SUCCEEDED'&&status!=='COMPLETED')return res.json({ok:true,status:status.toLowerCase()});
    const outputs=Array.isArray(data.output)?data.output:[];const videoSource=outputs.find(x=>typeof x==='string'&&/^https:\/\//.test(x));
    if(!videoSource)return res.status(502).json({ok:false,message:'Runway completed the task but did not return a video file.'});
    const media=await fetch(videoSource,{signal:AbortSignal.timeout(45000)});if(!media.ok)return res.status(502).json({ok:false,message:'The generated video is not downloadable yet. Check again shortly.'});
    const bytes=Buffer.from(await media.arrayBuffer());if(!bytes.length||bytes.length>60000000)return res.status(413).json({ok:false,message:'The generated video exceeds the 60 MB import limit.'});
    await mkdir(mediaDir,{recursive:true});const filename='runway-'+taskId+'.mp4';await writeFile(path.join(mediaDir,filename),bytes,{flag:'wx'}).catch(async err=>{if(err.code!=='EEXIST')throw err;});
    const mediaUrl='/media/'+filename;await pool.query("UPDATE ce_jobs SET status='completed',output_data=$1 WHERE id=$2",[ {...prior,taskStatus:'completed',mediaUrl,filename,provider:'Runway'},job.rows[0].id]);
    res.json({ok:true,status:'completed',videoUrl:mediaUrl,filename});
  }catch(e){console.error(e);res.status(502).json({ok:false,message:'The video task could not be checked. Please try again.'});}
});
app.use((err,_req,res,_next)=>{console.error('Unhandled API error',err);res.status(500).json({ok:false,error:'An unexpected server error occurred.'});});
await mkdir(mediaDir,{recursive:true});
await pool.query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
if (existsSync(path.resolve('dist/index.html'))) {
  app.use(express.static(path.resolve('dist')));
  app.use((req,res,next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api/') && !req.path.startsWith('/media/')) return res.sendFile(path.resolve('dist/index.html'));
    next();
  });
}
app.listen(port,()=>console.log('Creative Engine API listening on '+port));
