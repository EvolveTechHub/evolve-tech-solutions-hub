import { isAuthenticated, jsonReply } from "../../lib/admin-auth.js";

async function ensure(DB) {
  await DB.prepare("CREATE TABLE IF NOT EXISTS client_project_activity (id TEXT PRIMARY KEY,project_id TEXT NOT NULL,client_account_id TEXT NOT NULL,event_type TEXT NOT NULL,description TEXT NOT NULL,created_at TEXT NOT NULL)").run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS admin_project_activity_reads (
    project_id TEXT PRIMARY KEY, last_seen_at TEXT NOT NULL
  )`).run();
}
const clean=(v,n)=>typeof v==="string"?v.trim().slice(0,n):"";

export async function onRequestGet({request,env}) {
  try {
    if (!(await isAuthenticated(request,env))) return jsonReply({ok:false,message:"Staff sign-in required."},401);
    if (!env.DB) return jsonReply({ok:false,message:"Database is not configured."},503);
    await ensure(env.DB);
    const url=new URL(request.url), projectId=clean(url.searchParams.get("projectId"),80);
    const rows=await env.DB.prepare(`SELECT a.id,a.project_id,p.title AS project_title,
      COALESCE(c.full_name,c.email,'Client') AS client_name,a.event_type,a.description,a.created_at,
      CASE WHEN a.created_at>COALESCE(r.last_seen_at,'1970-01-01T00:00:00.000Z') THEN 1 ELSE 0 END AS unread
      FROM client_project_activity a
      JOIN client_projects p ON p.id=a.project_id
      LEFT JOIN client_accounts c ON c.id=a.client_account_id
      LEFT JOIN admin_project_activity_reads r ON r.project_id=a.project_id
      WHERE (?='' OR a.project_id=?)
      ORDER BY a.created_at DESC LIMIT 500`).bind(projectId,projectId).all();
    return jsonReply({ok:true,activity:rows.results||[]});
  } catch { return jsonReply({ok:false,message:"Project activity could not be loaded."},500); }
}
export async function onRequestPost({request,env}) {
  try {
    if (!(await isAuthenticated(request,env))) return jsonReply({ok:false,message:"Staff sign-in required."},401);
    if (!env.DB) return jsonReply({ok:false,message:"Database is not configured."},503);
    if (!request.headers.get("content-type")?.includes("application/json")) return jsonReply({ok:false,message:"Invalid request."},415);
    const body=await request.json(); await ensure(env.DB);
    const projectId=clean(body?.projectId,80),now=new Date().toISOString();
    if (projectId) {
      const exists=await env.DB.prepare("SELECT id FROM client_projects WHERE id=?").bind(projectId).first();
      if (!exists) return jsonReply({ok:false,message:"Project not found."},404);
      await env.DB.prepare("INSERT INTO admin_project_activity_reads(project_id,last_seen_at) VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET last_seen_at=excluded.last_seen_at").bind(projectId,now).run();
    } else {
      const projects=await env.DB.prepare("SELECT id FROM client_projects").all();
      for (const p of projects.results||[]) await env.DB.prepare("INSERT INTO admin_project_activity_reads(project_id,last_seen_at) VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET last_seen_at=excluded.last_seen_at").bind(p.id,now).run();
    }
    return jsonReply({ok:true,last_seen_at:now});
  } catch { return jsonReply({ok:false,message:"Activity read status could not be saved."},500); }
}
