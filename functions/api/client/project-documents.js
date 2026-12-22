import { clientFromRequest, clientJson, requireClientDB } from "../../lib/client-auth.js";

const MAX_CONTENT = 40000;
const clean = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";

async function ensureTable(DB) {
  await DB.prepare(`CREATE TABLE IF NOT EXISTS client_project_documents (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    client_account_id TEXT NOT NULL,
    title TEXT NOT NULL,
    document_type TEXT NOT NULL,
    content TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'Shared',
    review_note TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`).run();
  await DB.prepare("CREATE INDEX IF NOT EXISTS idx_project_documents_project ON client_project_documents(project_id, created_at DESC)").run();
}

export async function onRequestGet({ request, env }) {
  try {
    if (!env.DB || !env.SESSION_SECRET) return clientJson({ ok:false, message:"Project documents are not configured." },503);
    await requireClientDB(env);
    await ensureTable(env.DB);
    const accountId = await clientFromRequest(request, env);
    if (!accountId) return clientJson({ ok:false, message:"Sign in to view project documents." },401);
    const projectId = clean(new URL(request.url).searchParams.get("projectId"),80);
    const project = await env.DB.prepare("SELECT id FROM client_projects WHERE id=? AND client_account_id=?").bind(projectId,accountId).first();
    if (!project) return clientJson({ ok:false, message:"Project not found in your account." },404);
    const rows = await env.DB.prepare("SELECT id,title,document_type,content,version,status,review_note,created_by,created_at,updated_at FROM client_project_documents WHERE project_id=? AND client_account_id=? AND status!='Draft' ORDER BY title,version DESC").bind(projectId,accountId).all();
    return clientJson({ ok:true, documents:rows.results||[] });
  } catch { return clientJson({ ok:false, message:"Project documents could not be loaded." },500); }
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.DB || !env.SESSION_SECRET) return clientJson({ ok:false, message:"Project documents are not configured." },503);
    if (!request.headers.get("content-type")?.includes("application/json")) return clientJson({ ok:false, message:"Invalid request." },415);
    const raw = await request.text();
    if (raw.length > 5000) return clientJson({ ok:false, message:"Review request is too large." },413);
    let body; try { body = JSON.parse(raw); } catch { return clientJson({ ok:false, message:"Submit a valid review." },400); }
    await requireClientDB(env);
    await ensureTable(env.DB);
    const accountId = await clientFromRequest(request,env);
    if (!accountId) return clientJson({ ok:false, message:"Sign in to review project documents." },401);
    const projectId = clean(body?.projectId,80), documentId = clean(body?.documentId,80);
    const project = await env.DB.prepare("SELECT id FROM client_projects WHERE id=? AND client_account_id=?").bind(projectId,accountId).first();
    if (!project) return clientJson({ ok:false, message:"Project not found in your account." },404);
    const document = await env.DB.prepare("SELECT id FROM client_project_documents WHERE id=? AND project_id=? AND client_account_id=? AND status!='Draft'").bind(documentId,projectId,accountId).first();
    if (!document) return clientJson({ ok:false, message:"Document not found." },404);
    const status = clean(body.status,30), note = clean(body.note,2000);
    if (!["Reviewed","Changes requested","Approved"].includes(status)) return clientJson({ ok:false, message:"Choose a valid review decision." },400);
    const now = new Date().toISOString();
    await env.DB.prepare("UPDATE client_project_documents SET status=?,review_note=?,updated_at=? WHERE id=?").bind(status,note,now,documentId).run();
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS client_project_activity(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,client_account_id TEXT NOT NULL,event_type TEXT NOT NULL,description TEXT NOT NULL,created_at TEXT NOT NULL)").run();
    await env.DB.prepare("INSERT INTO client_project_activity(id,project_id,client_account_id,event_type,description,created_at) VALUES(?,?,?,'document_review',?,?)").bind(crypto.randomUUID(),projectId,accountId,"Client submitted document review: "+status+".",now).run();
    return clientJson({ ok:true, message:"Your document review has been recorded.", status });
  } catch { return clientJson({ ok:false, message:"Your document review could not be saved." },500); }
}
