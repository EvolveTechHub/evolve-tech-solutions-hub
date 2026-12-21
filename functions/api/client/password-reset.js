import {clientJson,requireClientDB,hashClientPassword,validClientEmail} from "../../lib/client-auth.js";
async function digest(value){const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));return [...bytes].map(x=>x.toString(16).padStart(2,"0")).join("");}
async function ensureResetTable(DB){await DB.prepare(`CREATE TABLE IF NOT EXISTS client_password_resets (id TEXT PRIMARY KEY, client_account_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL)`).run();await DB.prepare("CREATE INDEX IF NOT EXISTS idx_client_password_resets_account ON client_password_resets(client_account_id, created_at)").run();}
export async function onRequestPost({request,env}){
 if(!env.DB)return clientJson({ok:false,message:"Client account recovery is unavailable."},503);
 if(!request.headers.get("content-type")?.includes("application/json"))return clientJson({ok:false,message:"Invalid request."},415);
 try{
  const body=await request.json(),email=typeof body.email==="string"?body.email.trim().toLowerCase():"",token=typeof body.token==="string"?body.token.trim():"",password=typeof body.password==="string"?body.password:"";
  if(!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)||token.length<30||token.length>128)return clientJson({ok:false,message:"Enter the account email and valid one-time recovery code."},400);
  if(password.length<12||password.length>128)return clientJson({ok:false,message:"Choose a new password between 12 and 128 characters."},400);
  await requireClientDB(env);await ensureResetTable(env.DB);
  const tokenHash=await digest(token),now=new Date().toISOString();
  const reset=await env.DB.prepare("SELECT r.id,r.client_account_id,a.email FROM client_password_resets r JOIN client_accounts a ON a.id=r.client_account_id WHERE r.token_hash=? AND a.email=? COLLATE NOCASE AND r.used_at IS NULL AND r.expires_at>?").bind(tokenHash,email,now).first();
  if(!reset)return clientJson({ok:false,message:"The recovery code is invalid, expired, or already used. Ask an administrator for a new code."},400);
  const claimed=await env.DB.prepare("UPDATE client_password_resets SET used_at=? WHERE id=? AND used_at IS NULL AND expires_at>?").bind(now,reset.id,now).run();
  if(!claimed.meta||claimed.meta.changes!==1)return clientJson({ok:false,message:"The recovery code has already been used. Ask an administrator for a new code."},400);
  const credentials=await hashClientPassword(password);
  await env.DB.prepare("UPDATE client_accounts SET password_hash=?,password_salt=?,updated_at=? WHERE id=?").bind(credentials.hash,credentials.salt,now,reset.client_account_id).run();
  return clientJson({ok:true,message:"Password updated. You can now sign in with your new password."});
 }catch{return clientJson({ok:false,message:"Password could not be updated. Please try again; if the code was consumed, ask an administrator for a new one."},500);}
}
export async function onRequestOptions(){return new Response(null,{status:204,headers:{"allow":"POST, OPTIONS"}});}
