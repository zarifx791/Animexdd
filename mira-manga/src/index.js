const encoder = new TextEncoder();

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...extraHeaders }
  });
}
function clean(value, max = 500) { return String(value ?? "").trim().slice(0, max); }
function safeHttps(value) {
  try {
    const u = new URL(String(value || "").trim());
    return u.protocol === "https:" && !u.username && !u.password && !["localhost","127.0.0.1","::1"].includes(u.hostname.toLowerCase());
  } catch { return false; }
}
function isAllowedEmbed(value, env) {
  try {
    const host = new URL(value).hostname.toLowerCase();
    const allowed = String(env.EMBED_ALLOWED_HOSTS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
    return allowed.some(item => host === item || host.endsWith("." + item));
  } catch { return false; }
}
function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
}
function fromBase64url(value) {
  const normalized = value.replace(/-/g,"+").replace(/_/g,"/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
async function hmac(secret, value) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value))));
}
function constantTimeEqual(a,b) {
  const left=encoder.encode(String(a)), right=encoder.encode(String(b));
  let diff=left.length ^ right.length;
  for(let i=0;i<Math.max(left.length,right.length);i++) diff |= (left[i]||0) ^ (right[i]||0);
  return diff===0;
}
function cookieValue(request,name) {
  const header=request.headers.get("Cookie")||"";
  const safeName=String(name).replace(/[^a-zA-Z0-9_]/g,"");
  const pair=header.split(";").map(x=>x.trim()).find(x=>x.startsWith(safeName+"="));
  return pair?decodeURIComponent(pair.slice(safeName.length+1)):"";
}
function sameOrigin(request) {
  const origin=request.headers.get("Origin");
  if(!origin)return true;
  try{return new URL(origin).origin===new URL(request.url).origin}catch{return false}
}
async function createSession(secret) {
  const payload=base64url(encoder.encode(JSON.stringify({exp:Math.floor(Date.now()/1000)+21600,nonce:crypto.randomUUID()})));
  return payload+"."+await hmac(secret,payload);
}
async function verifySession(request,env) {
  if(!env.SESSION_SECRET)return false;
  const parts=cookieValue(request,"mira_admin").split(".");
  if(parts.length!==2)return false;
  const expected=await hmac(env.SESSION_SECRET,parts[0]);
  if(!constantTimeEqual(expected,parts[1]))return false;
  try{return Number(JSON.parse(new TextDecoder().decode(fromBase64url(parts[0]))).exp)>Math.floor(Date.now()/1000)}catch{return false}
}
async function readJson(request) {
  if(Number(request.headers.get("content-length")||0)>2000000)throw new Error("Request is too large.");
  return await request.json();
}
function slugify(title) {
  return String(title).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,55)||"manga";
}
async function adminLogin(request,env) {
  if(!sameOrigin(request))return json({error:"Request origin rejected."},403);
  if(!env.ADMIN_PASSWORD||!env.SESSION_SECRET)return json({error:"Admin secrets are not configured yet."},503);
  const body=await readJson(request), password=String(body.password||"");
  const ip=request.headers.get("CF-Connecting-IP")||"unknown";
  const ipHash=await hmac(env.SESSION_SECRET,ip);
  const recent=await env.DB.prepare("SELECT COUNT(*) AS total FROM admin_login_attempts WHERE ip_hash = ? AND attempted_at > datetime('now','-10 minutes')").bind(ipHash).first();
  if(Number(recent?.total||0)>=8)return json({error:"Too many attempts. Try again after 10 minutes."},429);
  if(!constantTimeEqual(password,env.ADMIN_PASSWORD)){
    await env.DB.prepare("INSERT INTO admin_login_attempts (ip_hash) VALUES (?)").bind(ipHash).run();
    return json({error:"Incorrect password."},401);
  }
  await env.DB.prepare("DELETE FROM admin_login_attempts WHERE ip_hash = ?").bind(ipHash).run();
  const token=await createSession(env.SESSION_SECRET);
  return json({ok:true},200,{"set-cookie":"mira_admin="+encodeURIComponent(token)+"; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=21600"});
}

const MANGA_SEARCH_QUERY = `query ($search: String) {
  Page(page: 1, perPage: 24) {
    media(search: $search, type: MANGA, isAdult: false, sort: SEARCH_MATCH) {
      id title { english romaji native } description(asHtml: false)
      coverImage { extraLarge large } bannerImage format status chapters volumes averageScore
      startDate { year } genres staff(sort: RELEVANCE, perPage: 8) { edges { role node { name { full } } } } siteUrl
    }
  }
}`;
const MANGA_DETAIL_QUERY = `query ($id: Int) {
  Media(id: $id, type: MANGA, isAdult: false) {
    id title { english romaji native } description(asHtml: false)
    coverImage { extraLarge large } bannerImage format status chapters volumes averageScore
    startDate { year } genres staff(sort: RELEVANCE, perPage: 8) { edges { role node { name { full } } } } siteUrl
  }
}`;
function mapAniListManga(item) {
  if (!item || !Number.isSafeInteger(Number(item.id)) || Number(item.id) < 1) throw new Error("Invalid manga metadata record.");
  const title=item.title?.english||item.title?.romaji||item.title?.native||"Untitled";
  const author=(item.staff?.edges||[]).filter(edge=>/story|art|author|writer|original creator/i.test(edge.role||"")).map(edge=>edge.node?.name?.full).filter(Boolean).slice(0,4).join(", ");
  return {anilistId:Number(item.id),title:clean(title,160),alternateTitles:[item.title?.english,item.title?.romaji,item.title?.native].filter(Boolean),
    description:clean(String(item.description||"").replace(/<[^>]*>/g," ").replace(/\s+/g," "),3000),
    coverUrl:[item.coverImage?.extraLarge,item.coverImage?.large].find(x=>typeof x==="string"&&x.startsWith("https://"))||"",
    bannerUrl:typeof item.bannerImage==="string"&&item.bannerImage.startsWith("https://")?item.bannerImage:"",
    format:clean(item.format||"",40),status:clean(item.status||"",40),chapters:item.chapters==null?null:Number(item.chapters),
    volumes:item.volumes==null?null:Number(item.volumes),score:item.averageScore==null?null:Number(item.averageScore),
    year:item.startDate?.year?Number(item.startDate.year):null,genres:(item.genres||[]).map(x=>clean(x,40)).filter(Boolean).slice(0,12),
    author,siteUrl:typeof item.siteUrl==="string"&&item.siteUrl.startsWith("https://")?item.siteUrl:""};
}
async function requestAniListManga(query,variables){
  const response=await fetch("https://graphql.anilist.co",{method:"POST",headers:{"content-type":"application/json",accept:"application/json"},body:JSON.stringify({query,variables})});
  if(!response.ok)throw new Error("Manga metadata provider returned HTTP "+response.status+".");
  const payload=await response.json();if(payload.errors?.length)throw new Error("Manga metadata provider returned an error.");return payload.data;
}

async function handleApi(request,env) {
  const url=new URL(request.url), path=url.pathname, method=request.method;
  if(path==="/api/health"&&method==="GET")return json({ok:true,service:"MiraManga API"});
  if(path==="/api/admin/login"&&method==="POST")return await adminLogin(request,env);

  if(path==="/api/report"&&method==="POST"){
    const body=await readJson(request);
    const contentUrl=clean(body.contentUrl,1500), workTitle=clean(body.workTitle,180);
    const reason=clean(body.reason,1200), contactEmail=clean(body.contactEmail,180);
    if(!safeHttps(contentUrl)||reason.length<12||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail))
      return json({error:"Add a valid HTTPS content link, a clear reason and a contact email."},400);
    await env.DB.prepare("INSERT INTO rights_reports (id,content_url,work_title,reason,contact_email) VALUES (?,?,?,?,?)")
      .bind(crypto.randomUUID(),contentUrl,workTitle,reason,contactEmail).run();
    return json({ok:true,message:"Your report was received for review."},201);
  }

  if(path.startsWith("/api/admin/")){
    if(!sameOrigin(request))return json({error:"Request origin rejected."},403);
    if(!await verifySession(request,env))return json({error:"Admin login required."},401);
    if(path==="/api/admin/logout"&&method==="POST")
      return json({ok:true},200,{"set-cookie":"mira_admin=; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=0"});

    if(path==="/api/admin/manga"&&method==="GET"){
      const result=await env.DB.prepare("SELECT m.*,(SELECT COUNT(*) FROM chapters c WHERE c.manga_id=m.id) AS chapter_count FROM manga m ORDER BY m.updated_at DESC LIMIT 300").all();
      return json(result.results||[]);
    }
    if(path==="/api/admin/manga"&&method==="POST"){
      const body=await readJson(request), title=clean(body.title,160);
      const rightsBasis=clean(body.rightsBasis,24), rightsNote=clean(body.rightsNote,1200), coverUrl=clean(body.coverUrl,1500);
      if(!title||!["owned","licensed","public_domain"].includes(rightsBasis)||rightsNote.length<8||body.rightsConfirmed!==true)
        return json({error:"Title, rights evidence and rights confirmation are required."},400);
      if(coverUrl&&!safeHttps(coverUrl))return json({error:"Cover image must be a public HTTPS URL."},400);
      const id=crypto.randomUUID(), slug=slugify(title)+"-"+id.slice(0,6);
      const status=body.publish===true?"published":"draft";
      await env.DB.prepare("INSERT INTO manga (id,slug,title,description,author,genres,cover_url,rights_basis,rights_note,rights_confirmed,status) VALUES (?,?,?,?,?,?,?,?,?,1,?)")
        .bind(id,slug,title,clean(body.description,3000),clean(body.author,160),clean(body.genres,300),coverUrl,rightsBasis,rightsNote,status).run();
      return json({ok:true,id,slug,status},201);
    }
    const mangaItem=path.match(/^\/api\/admin\/manga\/([a-f0-9-]+)$/i);
    if(mangaItem&&method==="PATCH"){
      const body=await readJson(request);
      if(!["published","draft"].includes(body.status))return json({error:"Status must be published or draft."},400);
      const result=await env.DB.prepare("UPDATE manga SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND rights_confirmed=1").bind(body.status,mangaItem[1]).run();
      if(!result.meta?.changes)return json({error:"Manga not found or rights confirmation missing."},404);
      return json({ok:true});
    }
    if(mangaItem&&method==="DELETE"){
      await env.DB.prepare("DELETE FROM chapters WHERE manga_id=?").bind(mangaItem[1]).run();
      await env.DB.prepare("DELETE FROM manga WHERE id=?").bind(mangaItem[1]).run();
      return json({ok:true});
    }
    const bulk=path.match(/^\/api\/admin\/manga\/([a-f0-9-]+)\/chapters\/bulk$/i);
    if(bulk&&method==="POST"){
      const body=await readJson(request), mangaId=bulk[1], urls=Array.isArray(body.urls)?body.urls:[];
      const start=Number(body.startNumber??1), step=Number(body.step??1), prefix=clean(body.titlePrefix||"Chapter",80)||"Chapter";
      const mode=body.readerMode==="embed"?"embed":"external";
      if(!urls.length||urls.length>1000)return json({error:"Paste between 1 and 1000 chapter URLs."},400);
      if(!Number.isFinite(start)||start<0||!Number.isFinite(step)||step<=0||step>100)return json({error:"Chapter numbering is invalid."},400);
      if(body.rightsConfirmed!==true)return json({error:"Confirm that you have the right to publish or embed every chapter link."},400);
      const manga=await env.DB.prepare("SELECT id FROM manga WHERE id=? AND rights_confirmed=1").bind(mangaId).first();
      if(!manga)return json({error:"Manga not found."},404);
      const statements=[];
      for(let i=0;i<urls.length;i++){
        const raw=typeof urls[i]==="string"?urls[i]:urls[i]?.url, readerUrl=clean(raw,1500);
        if(!safeHttps(readerUrl))return json({error:"Chapter line "+(i+1)+" must be a valid public HTTPS URL."},400);
        if(mode==="embed"&&!isAllowedEmbed(readerUrl,env))return json({error:"Chapter line "+(i+1)+" host is not allowlisted. Use External reader or add an authorized host to EMBED_ALLOWED_HOSTS."},400);
        const number=Number((start+i*step).toFixed(2)), chapterTitle=prefix+" "+number;
        statements.push(env.DB.prepare("INSERT INTO chapters (id,manga_id,chapter_number,title,reader_url,reader_mode,published) VALUES (?,?,?,?,?,?,1) ON CONFLICT(manga_id,chapter_number) DO UPDATE SET title=excluded.title,reader_url=excluded.reader_url,reader_mode=excluded.reader_mode,published=1")
          .bind(crypto.randomUUID(),mangaId,number,chapterTitle,readerUrl,mode));
      }
      for(let i=0;i<statements.length;i+=100)await env.DB.batch(statements.slice(i,i+100));
      await env.DB.prepare("UPDATE manga SET updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(mangaId).run();
      return json({ok:true,added:statements.length},201);
    }
    const chapterItem=path.match(/^\/api\/admin\/chapters\/([a-f0-9-]+)$/i);
    if(chapterItem&&method==="PATCH"){
      const body=await readJson(request), published=body.published===true?1:body.published===false?0:null;
      if(published===null)return json({error:"Published must be true or false."},400);
      await env.DB.prepare("UPDATE chapters SET published=? WHERE id=?").bind(published,chapterItem[1]).run();
      return json({ok:true});
    }
    if(chapterItem&&method==="DELETE"){
      await env.DB.prepare("DELETE FROM chapters WHERE id=?").bind(chapterItem[1]).run();
      return json({ok:true});
    }
    if(path==="/api/admin/reports"&&method==="GET"){
      const reports=await env.DB.prepare("SELECT * FROM rights_reports ORDER BY created_at DESC LIMIT 100").all();
      return json(reports.results||[]);
    }
    const reportItem=path.match(/^\/api\/admin\/reports\/([a-f0-9-]+)$/i);
    if(reportItem&&method==="PATCH"){
      const body=await readJson(request);
      if(!["new","reviewing","resolved"].includes(body.status))return json({error:"Invalid report status."},400);
      await env.DB.prepare("UPDATE rights_reports SET status=? WHERE id=?").bind(body.status,reportItem[1]).run();
      return json({ok:true});
    }
    return json({error:"Admin endpoint not found."},404);
  }

  if(path==="/api/discover/manga"&&method==="GET"){
    const q=clean(url.searchParams.get("q"),100);if(!q)return json({error:"Enter a manga title first."},400);
    try{const data=await requestAniListManga(MANGA_SEARCH_QUERY,{search:q});return json((data?.Page?.media||[]).map(mapAniListManga),200,{"cache-control":"public, max-age=300"});}
    catch(error){return json({error:"Manga discovery is temporarily unavailable."},502);}
  }
  const discoveredManga=path.match(/^\/api\/discover\/manga\/(\d+)$/);
  if(discoveredManga&&method==="GET"){
    try{const data=await requestAniListManga(MANGA_DETAIL_QUERY,{id:Number(discoveredManga[1])});if(!data?.Media)return json({error:"Manga not found in metadata catalogue."},404);return json(mapAniListManga(data.Media),200,{"cache-control":"public, max-age=3600"});}
    catch(error){return json({error:"Manga details are temporarily unavailable."},502);}
  }
  if(path==="/api/manga"&&method==="GET"){
    const q=clean(url.searchParams.get("q"),100);
    const result=await env.DB.prepare("SELECT id,slug,title,description,author,genres,cover_url,updated_at,(SELECT COUNT(*) FROM chapters c WHERE c.manga_id=manga.id AND c.published=1) AS chapter_count FROM manga WHERE status='published' AND (?='' OR title LIKE '%'||?||'%' OR author LIKE '%'||?||'%' OR genres LIKE '%'||?||'%') ORDER BY updated_at DESC LIMIT 100")
      .bind(q,q,q,q).all();
    return json(result.results||[]);
  }
  const series=path.match(/^\/api\/manga\/([a-z0-9-]+)$/i);
  if(series&&method==="GET"){
    const manga=await env.DB.prepare("SELECT id,slug,title,description,author,genres,cover_url,updated_at FROM manga WHERE slug=? AND status='published'").bind(series[1]).first();
    if(!manga)return json({error:"Manga not found."},404);
    const result=await env.DB.prepare("SELECT id,chapter_number,title,reader_url,reader_mode FROM chapters WHERE manga_id=? AND published=1 ORDER BY chapter_number ASC").bind(manga.id).all();
    const chapters=(result.results||[]).map(ch=>({...ch,embedAllowed:ch.reader_mode==="embed"&&isAllowedEmbed(ch.reader_url,env)}));
    return json({...manga,chapters});
  }
  return json({error:"API route not found."},404);
}

function withSecurityHeaders(response){
  const output=new Response(response.body,response);
  output.headers.set("x-content-type-options","nosniff");
  output.headers.set("referrer-policy","strict-origin-when-cross-origin");
  output.headers.set("permissions-policy","camera=(), microphone=(), geolocation=()");
  output.headers.set("content-security-policy","default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-src https:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
  return output;
}

export default {
  async fetch(request,env){
    try{
      const url=new URL(request.url);
      if(url.pathname.startsWith("/api/"))return withSecurityHeaders(await handleApi(request,env));
      if(url.pathname==="/admin")return withSecurityHeaders(await env.ASSETS.fetch(new Request(new URL("/admin.html",request.url),request)));
      return withSecurityHeaders(await env.ASSETS.fetch(request));
    }catch(error){
      console.error("MiraManga request failed:",error?.message||error);
      return json({error:"Something went wrong. Please try again."},500);
    }
  }
};
