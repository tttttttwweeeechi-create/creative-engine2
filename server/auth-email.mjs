import express from 'express';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

const hashToken = token => createHash('sha256').update(token).digest('hex');
const emailConfigured = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
const publicUrl = () => (process.env.APP_PUBLIC_URL || 'http://localhost:3000').replace(/\/$/, '');

async function sendEmail({to,subject,html}) {
  if (!emailConfigured()) return false;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method:'POST',
      headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json'},
      body:JSON.stringify({from:process.env.EMAIL_FROM,to:[to],subject,html}),
      signal:AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      console.error('Transactional email provider returned HTTP '+response.status+'.');
      return false;
    }
    return true;
  } catch (error) {
    console.error('Transactional email delivery failed:', error instanceof Error ? error.message : 'unknown error');
    return false;
  }
}

async function issueToken(pool,userId,purpose,minutes) {
  const token = randomBytes(32).toString('base64url');
  await pool.query('DELETE FROM ce_auth_tokens WHERE user_id=$1 AND purpose=$2',[userId,purpose]);
  await pool.query("INSERT INTO ce_auth_tokens(id,user_id,purpose,token_hash,expires_at) VALUES($1,$2,$3,$4,NOW()+($5 * INTERVAL '1 minute'))",[randomUUID(),userId,purpose,hashToken(token),minutes]);
  return token;
}

export async function sendVerificationEmail(pool,user,deliverEmail=sendEmail) {
  if (!emailConfigured()) return false;
  const token = await issueToken(pool,user.id,'email_verification',1440);
  const link = publicUrl()+'/?verify='+encodeURIComponent(token);
  const sent = await deliverEmail({
    to:user.email,
    subject:'Verify your Creative Engine email',
    html:'<p>Confirm your email address for Creative Engine.</p><p><a href="'+link+'">Verify email address</a></p><p>This link expires in 24 hours.</p>'
  });
  if (!sent) await pool.query("DELETE FROM ce_auth_tokens WHERE user_id=$1 AND purpose='email_verification'",[user.id]);
  return sent;
}

export function createAuthEmailRouter({pool,auth,deliverEmail=sendEmail}) {
  const router = express.Router();

  router.post('/password-reset/request', async (req,res) => {
    const email = String(req.body?.email||'').trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && emailConfigured()) {
      try {
        const user = await pool.query('SELECT id,email FROM ce_users WHERE email=$1',[email]);
        if (user.rowCount) {
          const token = await issueToken(pool,user.rows[0].id,'password_reset',30);
          const link = publicUrl()+'/?reset='+encodeURIComponent(token);
          const sent = await deliverEmail({
            to:email,
            subject:'Reset your Creative Engine password',
            html:'<p>A password reset was requested for your Creative Engine account.</p><p><a href="'+link+'">Reset password</a></p><p>This link expires in 30 minutes. If you did not request this, ignore this email.</p>'
          });
          if (!sent) await pool.query("DELETE FROM ce_auth_tokens WHERE user_id=$1 AND purpose='password_reset'",[user.rows[0].id]);
        }
      } catch (error) {
        console.error('Password reset request failed:',error instanceof Error?error.message:'unknown error');
      }
    }
    res.json({ok:true,message:'If an account exists and email delivery is configured, a password reset link will be sent.'});
  });

  router.post('/password-reset/confirm', async (req,res) => {
    const token = String(req.body?.token||'');
    const password = String(req.body?.password||'');
    if (!token || password.length<10) return res.status(400).json({ok:false,error:'Use a valid reset link and a password of at least 10 characters.'});
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const consumed = await client.query("UPDATE ce_auth_tokens SET consumed_at=NOW() WHERE token_hash=$1 AND purpose='password_reset' AND consumed_at IS NULL AND expires_at>NOW() RETURNING user_id",[hashToken(token)]);
      if (!consumed.rowCount) {
        await client.query('ROLLBACK');
        return res.status(400).json({ok:false,error:'This password reset link is invalid or has expired. Request a new one.'});
      }
      const passwordHash = await bcrypt.hash(password,12);
      await client.query('UPDATE ce_users SET password_hash=$1,token_version=token_version+1 WHERE id=$2',[passwordHash,consumed.rows[0].user_id]);
      await client.query("DELETE FROM ce_auth_tokens WHERE user_id=$1 AND purpose='password_reset'",[consumed.rows[0].user_id]);
      await client.query('COMMIT');
      res.json({ok:true,message:'Password updated. Sign in with your new password.'});
    } catch (error) {
      await client.query('ROLLBACK').catch(()=>{});
      console.error('Password reset confirmation failed:',error instanceof Error?error.message:'unknown error');
      res.status(500).json({ok:false,error:'Could not reset the password. Please try again.'});
    } finally { client.release(); }
  });

  router.post('/email-verification/request',auth,async (req,res) => {
    if (req.user.emailVerifiedAt) return res.json({ok:true,message:'Your email address is already verified.'});
    if (!emailConfigured()) return res.status(503).json({ok:false,error:'Email delivery is not configured on this server yet.'});
    try {
      const sent = await sendVerificationEmail(pool,req.user,deliverEmail);
      if (!sent) return res.status(502).json({ok:false,error:'The verification email could not be sent. Try again later.'});
      res.json({ok:true,message:'Verification email sent.'});
    } catch (error) {
      console.error('Email verification request failed:',error instanceof Error?error.message:'unknown error');
      res.status(500).json({ok:false,error:'Could not send the verification email.'});
    }
  });

  router.post('/email-verification/confirm',async (req,res) => {
    const token = String(req.body?.token||'');
    if (!token) return res.status(400).json({ok:false,error:'A verification token is required.'});
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const consumed = await client.query("UPDATE ce_auth_tokens SET consumed_at=NOW() WHERE token_hash=$1 AND purpose='email_verification' AND consumed_at IS NULL AND expires_at>NOW() RETURNING user_id",[hashToken(token)]);
      if (!consumed.rowCount) {
        await client.query('ROLLBACK');
        return res.status(400).json({ok:false,error:'This verification link is invalid or has expired.'});
      }
      await client.query('UPDATE ce_users SET email_verified_at=NOW() WHERE id=$1',[consumed.rows[0].user_id]);
      await client.query("DELETE FROM ce_auth_tokens WHERE user_id=$1 AND purpose='email_verification'",[consumed.rows[0].user_id]);
      await client.query('COMMIT');
      res.json({ok:true,message:'Email address verified.'});
    } catch (error) {
      await client.query('ROLLBACK').catch(()=>{});
      console.error('Email verification confirmation failed:',error instanceof Error?error.message:'unknown error');
      res.status(500).json({ok:false,error:'Could not verify this email address.'});
    } finally { client.release(); }
  });

  return router;
}
