import {isAuthenticated,jsonReply} from "../../lib/admin-auth.js";
import {requireClientDB,validClientEmail} from "../../lib/client-auth.js";
function b64url(bytes){let s="";for(const b of bytes)s+=String.fromCharCode(b);return btoa(s).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/g,"");}
async function digest(value){const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));return [...bytes].map(x=>x.toString(16).padStart(2,"0")).join("");}
async function ensureResetTable(DB){await DB.prepare(`CREATE TABLE IF NOT EXISTS client_password_resets (id TEXT PRIMARY KEY, client_account_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL)`).run();await DB.prepare("CREATE INDEX IF NOT EXISTS idx_client_password_resets_account ON client_password_resets(client_account_id, created_at)").run();}
export async function onRequestPost({request,env}){
 if(!await isAuthenticated(request,env))return jsonReply({ok:false,message:"Admin sign-in required."},401);
 if(!env.DB)return jsonReply({ok:false,message:"Database unavailable."},503);
 if(!request.headers.get("content-type")?.includes("application/json"))return jsonReply({ok:false,message:"Invalid request."},415);
 try{
  const body=await request.json(),email=typeof body.email==="string"?body.email.trim().toLowerCase():"";
  if(!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email))return jsonReply({ok:false,message:"Enter a valid client email address."},400);
  await requireClientDB(env);await ensureResetTable(env.DB);
  const account=await env.DB.prepare("SELECT id,full_name,email FROM client_accounts WHERE email=? COLLATE NOCASE").bind(email).first();
  if(!account)return jsonReply({ok:false,message:"No client account matches that email address."},404);
  const token=b64url(crypto.getRandomValues(new Uint8Array(32))),tokenHash=await digest(token),now=new Date(),expires=new Date(now.getTime()+20*60*1000).toISOString();
  await env.DB.prepare("UPDATE client_password_resets SET used_at=? WHERE client_account_id=? AND used_at IS NULL").bind(now.toISOString(),account.id).run();
  await env.DB.prepare("INSERT INTO client_password_resets (id,client_account_id,token_hash,expires_at,created_at) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(),account.id,tokenHash,expires,now.toISOString()).run();
  return jsonReply({ok:true,client:{name:account.full_name,email:account.email},resetToken:token,expiresAt:expires,message:"One-time reset code created. Copy it now; it will not be shown again."});
 }catch{return jsonReply({ok:false,message:"Could not create the recovery code. Please try again."},500);}
}
export async function onRequestOptions(){return new Response(null,{status:204,headers:{"allow":"POST, OPTIONS"}});}
