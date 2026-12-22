import { clientFromRequest, clientJson, requireClientDB } from "../../lib/client-auth.js";

async function ensure(DB) {
  await DB.prepare(`CREATE TABLE IF NOT EXISTS client_project_activity (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, client_account_id TEXT NOT NULL,
    event_type TEXT NOT NULL, description TEXT NOT NULL, created_at TEXT NOT NULL
  )`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS client_project_reads (
    project_id TEXT NOT NULL, client_account_id TEXT NOT NULL, last_seen_at TEXT NOT NULL,
    PRIMARY KEY(project_id,client_account_id)
  )`).run();
}
const clean=(v,n)=>typeof v==="string"?v.trim().slice(0,n):"";
export async function onRequestGet({request,env}) {
  try {
    if (!env.DB||!env.SESSION_SECRET) return clientJson({ok:false,message:"Project activity is not configured."},503);
    await requireClientDB(env); await ensure(env.DB);
    const account=await clientFromRequest(request,env);
    if (!account) return clientJson({ok:false,message:"Sign in to view project activity."},401);
    const projectId=clean(new URL(request.url).searchParams.get("projectId"),80);
    if (projectId) {
      const owned=await env.DB.prepare("SELECT id FROM client_projects WHERE id=? AND client_account_id=?").bind(projectId,account).first();
      if (!owned) return clientJson({ok:false,message:"Project not found."},404);
    }
    const rows=await env.DB.prepare(`SELECT a.id,a.project_id,p.title AS project_title,a.event_type,a.description,a.created_at,
      CASE WHEN a.created_at>COALESCE(r.last_seen_at,'1970-01-01T00:00:00.000Z') THEN 1 ELSE 0 END AS unread
      FROM client_project_activity a
      JOIN client_projects p ON p.id=a.project_id
      LEFT JOIN client_project_reads r ON r.project_id=a.project_id AND r.client_account_id=a.client_account_id
      WHERE a.client_account_id=? AND (?='' OR a.project_id=?)
      ORDER BY a.created_at DESC LIMIT 500`).bind(account,projectId,projectId).all();
    return clientJson({ok:true,activity:rows.results||[]});
  } catch { return clientJson({ok:false,message:"Project activity could not be loaded."},500); }
}
export async function onRequestPost({request,env}) {
  try {
    if (!env.DB||!env.SESSION_SECRET) return clientJson({ok:false,message:"Project activity is not configured."},503);
    if (!request.headers.get("content-type")?.includes("application/json")) return clientJson({ok:false,message:"Invalid request."},415);
    await requireClientDB(env); await ensure(env.DB);
    const account=await clientFromRequest(request,env);
    if (!account) return clientJson({ok:false,message:"Sign in to update activity read status."},401);
    const body=await request.json(),projectId=clean(body?.projectId,80),now=new Date().toISOString();
    if (projectId) {
      const owned=await env.DB.prepare("SELECT id FROM client_projects WHERE id=? AND client_account_id=?").bind(projectId,account).first();
      if (!owned) return clientJson({ok:false,message:"Project not found."},404);
      await env.DB.prepare("INSERT INTO client_project_reads(project_id,client_account_id,last_seen_at) VALUES(?,?,?) ON CONFLICT(project_id,client_account_id) DO UPDATE SET last_seen_at=excluded.last_seen_at").bind(projectId,account,now).run();
    } else {
      const projects=await env.DB.prepare("SELECT id FROM client_projects WHERE client_account_id=?").bind(account).all();
      for (const p of projects.results||[]) await env.DB.prepare("INSERT INTO client_project_reads(project_id,client_account_id,last_seen_at) VALUES(?,?,?) ON CONFLICT(project_id,client_account_id) DO UPDATE SET last_seen_at=excluded.last_seen_at").bind(p.id,account,now).run();
    }
    return clientJson({ok:true,last_seen_at:now});
  } catch { return clientJson({ok:false,message:"Activity read status could not be saved."},500); }
}
