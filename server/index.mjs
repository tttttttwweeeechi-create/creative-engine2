import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const { Pool } = pg;
const app = express();
const port = Number(process.env.PORT || 3000);
const mediaDir = path.resolve(process.env.MEDIA_DIR || './data/media');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined });
const jwtSecret = process.env.JWT_SECRET;
if (!process.env.DATABASE_URL || !jwtSecret || jwtSecret.length < 32) { console.error('DATABASE_URL and JWT_SECRET (32+ chars) are required.'); process.exit(1); }
app.disable('x-powered-by');
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: process.env.APP_ORIGIN || false, credentials: true }));
app.use(express.json({ limit: '20mb' }));
app.use('/media', express.static(mediaDir, { fallthrough: false, immutable: true, maxAge: '1y' }));
app.use('/api/auth', rateLimit({ windowMs: 900000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }));
app.use('/api/ai', rateLimit({ windowMs: 60000, limit: 12, standardHeaders: 'draft-7', legacyHeaders: false }));

function setSession(res, user) {
  const token = jwt.sign({ sub: user.id, email: user.email }, jwtSecret, { expiresIn: '7d', issuer: 'creative-engine-2' });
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
    const result = await pool.query('SELECT id,email,display_name AS "displayName" FROM ce_users WHERE id=$1', [payload.sub]);
    if (!result.rowCount) return res.status(401).json({ ok:false, error:'Session is no longer valid.' });
    req.user = result.rows[0]; next();
  } catch { return res.status(401).json({ ok:false, error:'Please sign in again.' }); }
}
const safeUser = u => ({ id:u.id, email:u.email, displayName:u.displayName });

app.get('/api/health', async (_req,res) => { try { await pool.query('SELECT 1'); res.json({ok:true,name:'Creative Engine API',version:'1.0.0',database:'connected'}); } catch { res.status(503).json({ok:false,database:'unavailable'}); } });
app.post('/api/auth/register', async (req,res) => {
  const email=String(req.body?.email||'').trim().toLowerCase(), password=String(req.body?.password||''), displayName=String(req.body?.displayName||'').trim().slice(0,80);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length<10) return res.status(400).json({ok:false,error:'Enter a valid email and a password of at least 10 characters.'});
  try { const hash=await bcrypt.hash(password,12); const r=await pool.query('INSERT INTO ce_users(id,email,password_hash,display_name) VALUES($1,$2,$3,$4) RETURNING id,email,display_name AS "displayName"',[randomUUID(),email,hash,displayName||email.split('@')[0]]); setSession(res,r.rows[0]); res.status(201).json({ok:true,user:safeUser(r.rows[0])}); }
  catch(e) { if(e.code==='23505') return res.status(409).json({ok:false,error:'An account with this email already exists.'}); console.error(e); res.status(500).json({ok:false,error:'Could not create account.'}); }
});
app.post('/api/auth/login', async (req,res) => {
  const email=String(req.body?.email||'').trim().toLowerCase(), password=String(req.body?.password||'');
  try { const r=await pool.query('SELECT id,email,password_hash,display_name AS "displayName" FROM ce_users WHERE email=$1',[email]); const u=r.rows[0]; if(!u || !(await bcrypt.compare(password,u.password_hash))) return res.status(401).json({ok:false,error:'Email or password is incorrect.'}); setSession(res,u); res.json({ok:true,user:safeUser(u)}); }
  catch(e) { console.error(e); res.status(500).json({ok:false,error:'Could not sign in.'}); }
});
app.post('/api/auth/logout',(_req,res)=>{res.setHeader('Set-Cookie','ce_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'+(process.env.NODE_ENV==='production'?'; Secure':''));res.json({ok:true});});
app.get('/api/auth/me',auth,(req,res)=>res.json({ok:true,user:safeUser(req.user)}));

app.get('/api/providers/status',auth,(_req,res)=>{
  const groups=[
    {category:'Video generation',providers:[{id:'runway',name:'Runway',configured:!!process.env.RUNWAY_API_KEY,adapterReady:true}]},
    {category:'Voice, music and sound',providers:[{id:'elevenlabs',name:'ElevenLabs',configured:!!process.env.ELEVENLABS_API_KEY,adapterReady:true}]},
    {category:'AI planning',providers:[{id:'ai-compatible',name:process.env.AI_PROVIDER_NAME||'Configured AI provider',configured:!!(process.env.AI_API_KEY&&process.env.AI_BASE_URL&&process.env.AI_MODEL),adapterReady:true}]}
  ]; res.json({ok:true,groups,providers:{runway:!!process.env.RUNWAY_API_KEY,elevenlabs:!!process.env.ELEVENLABS_API_KEY,intelligence:!!(process.env.AI_API_KEY&&process.env.AI_BASE_URL&&process.env.AI_MODEL)}});
});
app.get('/api/providers/health',auth,async(_req,res)=>{
  const check=async(name,url,headers)=>{if(!process.env[name])return{status:'missing',message:'Key not configured'};try{const r=await fetch(url,{headers,signal:AbortSignal.timeout(10000)});return r.ok?{status:'connected',message:'Read-only check passed'}:{status:r.status===401?'rejected':r.status===429?'rate_limited':'unavailable',message:'Provider returned HTTP '+r.status};}catch{return{status:'unavailable',message:'Provider could not be reached'};}};
  const [runway,elevenlabs]=await Promise.all([check('RUNWAY_API_KEY','https://api.dev.runwayml.com/v1/organization',{Authorization:'Bearer '+(process.env.RUNWAY_API_KEY||''),'X-Runway-Version':'2024-11-06'}),check('ELEVENLABS_API_KEY','https://api.elevenlabs.io/v1/user/subscription',{'xi-api-key':process.env.ELEVENLABS_API_KEY||''})]); res.json({ok:true,readOnly:true,providers:{runway,elevenlabs}});
});

app.get('/api/projects',auth,async(req,res)=>{const r=await pool.query('SELECT id,name,updated_at AS "updatedAt",octet_length(project_data::text) AS "sizeBytes" FROM ce_projects WHERE owner_id=$1 ORDER BY updated_at DESC',[req.user.id]);res.json({ok:true,items:r.rows});});
app.post('/api/projects',auth,async(req,res)=>{const name=String(req.body?.name||'Untitled project').trim().slice(0,120),raw=typeof req.body?.projectData==='string'?req.body.projectData:JSON.stringify(req.body?.data||{});if(raw.length>4500000)return res.status(413).json({ok:false,error:'Project exceeds the 4.5 MB cloud-save limit.'});let data;try{data=JSON.parse(raw);}catch{return res.status(400).json({ok:false,error:'Project data is not valid JSON.'});}const projectId=String(req.body?.projectId||'');const expected=String(req.body?.expectedUpdatedAt||'');if(projectId){const prior=await pool.query('SELECT updated_at AS "updatedAt" FROM ce_projects WHERE id=$1 AND owner_id=$2',[projectId,req.user.id]);if(!prior.rowCount)return res.status(404).json({ok:false,error:'Project not found.'});if(!expected||new Date(prior.rows[0].updatedAt).getTime()!==new Date(expected).getTime())return res.status(409).json({ok:false,error:'A newer save exists. Reopen the latest project before updating.'});const updated=await pool.query('UPDATE ce_projects SET name=$1,project_data=$2,updated_at=NOW() WHERE id=$3 AND owner_id=$4 RETURNING id,name,updated_at AS "updatedAt",octet_length(project_data::text) AS "sizeBytes"',[name,data,projectId,req.user.id]);return res.json({ok:true,...updated.rows[0],historySaved:false,cleanupPending:false});}const id=randomUUID();const created=await pool.query('INSERT INTO ce_projects(id,owner_id,name,project_data) VALUES($1,$2,$3,$4) RETURNING id,name,updated_at AS "updatedAt",octet_length(project_data::text) AS "sizeBytes"',[id,req.user.id,name,data]);res.status(201).json({ok:true,...created.rows[0],historySaved:false,cleanupPending:false});});
app.get('/api/projects/:id',auth,async(req,res)=>{const r=await pool.query('SELECT id,name,project_data,updated_at AS "updatedAt" FROM ce_projects WHERE id=$1 AND owner_id=$2',[req.params.id,req.user.id]);if(!r.rowCount)return res.status(404).json({ok:false,error:'Project not found.'});res.json({ok:true,id:r.rows[0].id,name:r.rows[0].name,updatedAt:r.rows[0].updatedAt,projectData:JSON.stringify(r.rows[0].project_data)});});
app.delete('/api/projects/:id',auth,async(req,res)=>{const r=await pool.query('DELETE FROM ce_projects WHERE id=$1 AND owner_id=$2 RETURNING id',[req.params.id,req.user.id]);if(!r.rowCount)return res.status(404).json({ok:false,error:'Project not found.'});res.json({ok:true});});

app.post('/api/intelligence/plan',auth,async(req,res)=>{
  const prompt=String(req.body?.prompt||'').trim().slice(0,12000);if(!prompt)return res.status(400).json({ok:false,error:'A prompt is required.'});
  if(!process.env.AI_API_KEY||!process.env.AI_BASE_URL||!process.env.AI_MODEL)return res.status(503).json({ok:false,error:'AI planning is not configured yet.'});
  try { const r=await fetch(process.env.AI_BASE_URL.replace(/\/$/,'')+'/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+process.env.AI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model:process.env.AI_MODEL,messages:[{role:'system',content:'You are Creative Engine 2, a practical creative-production assistant. Never claim an asset was generated unless a provider created it.'},{role:'user',content:'Create a practical production plan with understanding, steps, assets_needed, risks and next_action. Request: '+prompt}],temperature:0.35}),signal:AbortSignal.timeout(45000)});const data=await r.json();if(!r.ok)return res.status(502).json({ok:false,error:'AI provider returned HTTP '+r.status+'.'});const answer=data.choices?.[0]?.message?.content;if(!answer)return res.status(502).json({ok:false,error:'AI provider returned no answer.'});const jobId=randomUUID();await pool.query('INSERT INTO ce_jobs(id,owner_id,kind,status,input_data,output_data) VALUES($1,$2,$3,$4,$5,$6)',[jobId,req.user.id,'intelligence_plan','completed',{prompt},{answer}]);res.json({ok:true,jobId,answer}); }
  catch(e){console.error(e);res.status(502).json({ok:false,error:'AI planning service is unavailable.'});}
});

app.get('/api/providers/elevenlabs/voices',auth,async(_req,res)=>{if(!process.env.ELEVENLABS_API_KEY)return res.status(503).json({ok:false,error:'ElevenLabs is not configured.'});const r=await fetch('https://api.elevenlabs.io/v1/voices',{headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY},signal:AbortSignal.timeout(20000)});const data=await r.json();res.status(r.status).json(r.ok?{ok:true,voices:data.voices||[]}: {ok:false,error:'ElevenLabs could not return voices.'});});
async function elevenAudio(req,res,kind){
  if(!process.env.ELEVENLABS_API_KEY)return res.status(503).json({ok:false,error:'ElevenLabs is not configured.'});
  const prompt=String(req.body?.text||req.body?.prompt||'').trim().slice(0,5000);if(!prompt)return res.status(400).json({ok:false,error:'A description or text is required.'});
  let url,body;
  if(kind==='speech'){const voice=String(req.body?.voiceId||'');if(!/^[A-Za-z0-9_-]{2,80}$/.test(voice))return res.status(400).json({ok:false,error:'A valid voice ID is required.'});url='https://api.elevenlabs.io/v1/text-to-speech/'+encodeURIComponent(voice)+'?output_format=mp3_44100_128';body={text:prompt,model_id:'eleven_multilingual_v2'};}
  else if(kind==='sound'){url='https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128';body={text:prompt,duration_seconds:Math.min(22,Math.max(0.5,Number(req.body?.durationSeconds||5)))};}
  else {url='https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128';body={prompt,music_length_ms:Math.min(180000,Math.max(10000,Number(req.body?.durationSeconds||30)*1000))};}
  const r=await fetch(url,{method:'POST',headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY,'Content-Type':'application/json',Accept:'audio/mpeg'},body:JSON.stringify(body),signal:AbortSignal.timeout(120000)});if(!r.ok)return res.status(502).json({ok:false,error:'ElevenLabs returned HTTP '+r.status+'.'});const bytes=Buffer.from(await r.arrayBuffer());await mkdir(mediaDir,{recursive:true});const filename='ce-'+randomUUID()+'.mp3';await writeFile(path.join(mediaDir,filename),bytes,{flag:'wx'});res.json({ok:true,audioUrl:'/media/'+filename,filename,provider:'ElevenLabs',jobId:randomUUID()});
}
app.post('/api/providers/elevenlabs/speech',auth,(req,res)=>elevenAudio(req,res,'speech'));
app.post('/api/providers/elevenlabs/sound-effects',auth,(req,res)=>elevenAudio(req,res,'sound'));
app.post('/api/providers/elevenlabs/music',auth,(req,res)=>elevenAudio(req,res,'music'));

app.post('/api/motion/generate',auth,async(req,res)=>{if(!process.env.RUNWAY_API_KEY)return res.status(503).json({ok:false,error:'Runway is not configured.'});const prompt=String(req.body?.prompt||'').trim().slice(0,1000);if(!prompt)return res.status(400).json({ok:false,error:'A video prompt is required.'});const r=await fetch('https://api.dev.runwayml.com/v1/text_to_video',{method:'POST',headers:{Authorization:'Bearer '+process.env.RUNWAY_API_KEY,'X-Runway-Version':'2024-11-06','Content-Type':'application/json'},body:JSON.stringify({model:process.env.RUNWAY_MODEL||'gen4_turbo',promptText:prompt,duration:Math.min(10,Math.max(5,Number(req.body?.durationSeconds||5))),ratio:'1280:720'}),signal:AbortSignal.timeout(45000)});const data=await r.json();res.status(r.status).json(r.ok?{ok:true,taskId:data.id||data.taskId,status:data.status||'PENDING'}:{ok:false,message:data.error||'Runway rejected the request.'});});
app.get('/api/motion/task/:taskId',auth,async(req,res)=>{if(!process.env.RUNWAY_API_KEY)return res.status(503).json({ok:false,error:'Runway is not configured.'});const r=await fetch('https://api.dev.runwayml.com/v1/tasks/'+encodeURIComponent(req.params.taskId),{headers:{Authorization:'Bearer '+process.env.RUNWAY_API_KEY,'X-Runway-Version':'2024-11-06'},signal:AbortSignal.timeout(20000)});const data=await r.json();const status=String(data.status||'processing').toLowerCase();const output=Array.isArray(data.output)?data.output[0]:data.output;res.status(r.status).json(r.ok?{ok:true,status:status==='succeeded'?'completed':status==='failed'?'failed':status,videoUrl:typeof output==='string'?output:output?.url,filename:'creative-engine-generated-video.mp4',message:data.failure||undefined}:{ok:false,message:'Could not retrieve Runway task.'});});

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