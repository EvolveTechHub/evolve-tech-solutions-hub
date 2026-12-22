import { isAuthenticated, jsonReply } from "../../lib/admin-auth.js";

export async function onRequestGet({request,env}){
  try{
    if(!(await isAuthenticated(request,env)))return jsonReply({ok:false,message:"Please sign in to view service analytics."},401);
    if(!env.DB)return jsonReply({ok:false,message:"Database is not configured."},503);
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS client_ai_tasks (id TEXT PRIMARY KEY,client_account_id TEXT NOT NULL,service TEXT NOT NULL,task_mode TEXT NOT NULL,objective TEXT NOT NULL,result TEXT NOT NULL,model TEXT NOT NULL,created_at TEXT NOT NULL)").run();
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS client_projects (id TEXT PRIMARY KEY,client_account_id TEXT NOT NULL,source_ai_task_id TEXT NOT NULL UNIQUE,title TEXT NOT NULL,service TEXT NOT NULL,objective TEXT NOT NULL,scope_snapshot TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'Planned',created_at TEXT NOT NULL,updated_at TEXT NOT NULL)").run();
    const [tasks,projects,statuses,requests,daily]=await Promise.all([
      env.DB.prepare("SELECT service,COUNT(*) AS total,COUNT(DISTINCT client_account_id) AS clients FROM client_ai_tasks GROUP BY service ORDER BY total DESC").all(),
      env.DB.prepare("SELECT service,COUNT(*) AS total FROM client_projects GROUP BY service ORDER BY total DESC").all(),
      env.DB.prepare("SELECT status,COUNT(*) AS total FROM client_projects GROUP BY status ORDER BY total DESC").all(),
      env.DB.prepare("SELECT interest AS service,COUNT(*) AS total FROM submissions WHERE type='client_request' GROUP BY interest ORDER BY total DESC").all(),
      env.DB.prepare("SELECT substr(created_at,1,10) AS day,COUNT(*) AS total FROM client_ai_tasks WHERE created_at>=datetime('now','-29 days') GROUP BY substr(created_at,1,10) ORDER BY day").all()
    ]);
    return jsonReply({ok:true,tasks:tasks.results||[],projects:projects.results||[],statuses:statuses.results||[],requests:requests.results||[],daily:daily.results||[]});
  }catch{return jsonReply({ok:false,message:"Service analytics could not be loaded."},500);}
}
