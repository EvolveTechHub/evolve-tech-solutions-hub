import { isAuthenticated, jsonReply } from "../../lib/admin-auth.js";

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
    if (!(await isAuthenticated(request,env))) return jsonReply({ok:false,message:"Staff sign-in required."},401);
    if (!env.DB) return jsonReply({ok:false,message:"Database is not configured."},503);
    await ensureTable(env.DB);
    const projectId = clean(new URL(request.url).searchParams.get("projectId"),80);
    if (!projectId) return jsonReply({ok:false,message:"Choose a project."},400);
    const rows = await env.DB.prepare("SELECT id,title,document_type,content,version,status,review_note,created_by,created_at,updated_at FROM client_project_documents WHERE project_id=? ORDER BY title,version DESC").bind(projectId).all();
    return jsonReply({ok:true,documents:rows.results||[]});
  } catch { return jsonReply({ok:false,message:"Project documents could not be loaded."},500); }
}

export async function onRequestPost({ request, env }) {
  try {
    if (!(await isAuthenticated(request,env))) return jsonReply({ok:false,message:"Staff sign-in required."},401);
    if (!env.DB) return jsonReply({ok:false,message:"Database is not configured."},503);
    if (!request.headers.get("content-type")?.includes("application/json")) return jsonReply({ok:false,message:"Invalid request."},415);
    const raw = await request.text();
    if (raw.length > MAX_CONTENT + 2000) return jsonReply({ok:false,message:"Document is too large. Keep it within 40,000 characters."},413);
    let body; try { body = JSON.parse(raw); } catch { return jsonReply({ok:false,message:"Submit a valid document."},400); }
    await ensureTable(env.DB);
    const projectId = clean(body?.projectId,80), title = clean(body?.title,140);
    const documentType = clean(body?.documentType,60) || "Project document";
    const content = typeof body?.content === "string" ? body.content.trim() : "";
    if (!projectId || !title || !content) return jsonReply({ok:false,message:"Choose a project and provide a document title and content."},400);
    if (content.length > MAX_CONTENT) return jsonReply({ok:false,message:"Document content must not exceed 40,000 characters."},413);
    const project = await env.DB.prepare("SELECT id,client_account_id FROM client_projects WHERE id=?").bind(projectId).first();
    if (!project) return jsonReply({ok:false,message:"Project not found."},404);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM client_project_documents WHERE project_id=?").bind(projectId).first();
    if ((count?.n||0) >= 200) return jsonReply({ok:false,message:"This project has reached its 200 document-version limit."},400);
    const previous = await env.DB.prepare("SELECT COALESCE(MAX(version),0) AS version FROM client_project_documents WHERE project_id=? AND title=? AND document_type=?").bind(projectId,title,documentType).first();
    const version = (previous?.version||0)+1, id = crypto.randomUUID(), now = new Date().toISOString();
    await env.DB.prepare("INSERT INTO client_project_documents(id,project_id,client_account_id,title,document_type,content,version,status,review_note,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'Shared','','team',?,?)").bind(id,projectId,project.client_account_id,title,documentType,content,version,now,now).run();
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS client_project_activity(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,client_account_id TEXT NOT NULL,event_type TEXT NOT NULL,description TEXT NOT NULL,created_at TEXT NOT NULL)").run();
    await env.DB.prepare("INSERT INTO client_project_activity(id,project_id,client_account_id,event_type,description,created_at) VALUES(?,?,?,'document_published',?,?)").bind(crypto.randomUUID(),projectId,project.client_account_id,"Evolve shared document: "+title+" (v"+version+").",now).run();
    return jsonReply({ok:true,message:"Document version shared with the client.",document:{id,title,document_type:documentType,version,status:"Shared",created_at:now}},201);
  } catch { return jsonReply({ok:false,message:"The project document could not be saved."},500); }
}
