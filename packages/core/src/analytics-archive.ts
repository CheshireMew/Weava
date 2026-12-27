import {recordAnalyticsResult} from './job-receipts.ts';
import Database from 'better-sqlite3';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,statSync,statfsSync} from 'node:fs';
import {join} from 'node:path';
import {WeavaError} from '@weava/contracts';
import {digestFile} from './file-io.ts';
import {analyticsFile} from './archive-integrity.ts';
import {validDay} from './analytics-dates.ts';
export function analyticsArchiveSchema(db:Database.Database){db.exec(`
  CREATE TABLE IF NOT EXISTS analytics_archives(id TEXT PRIMARY KEY,path TEXT NOT NULL,created_at TEXT NOT NULL,before_date TEXT NOT NULL,review TEXT NOT NULL UNIQUE,hash TEXT NOT NULL,bytes INTEGER NOT NULL,events INTEGER NOT NULL,views INTEGER NOT NULL,clicks INTEGER NOT NULL,restored_at TEXT);
  CREATE TABLE IF NOT EXISTS analytics_archive_days(archive_id TEXT NOT NULL,day TEXT NOT NULL,path TEXT NOT NULL,views INTEGER NOT NULL,clicks INTEGER NOT NULL,visitors INTEGER NOT NULL,sessions INTEGER NOT NULL,PRIMARY KEY(archive_id,day,path));
  CREATE TABLE IF NOT EXISTS analytics_archive_visitors(archive_id TEXT NOT NULL,day TEXT NOT NULL,path TEXT NOT NULL,visitor_key TEXT NOT NULL,PRIMARY KEY(archive_id,day,path,visitor_key));
  CREATE TABLE IF NOT EXISTS analytics_archive_sessions(archive_id TEXT NOT NULL,day TEXT NOT NULL,path TEXT NOT NULL,visitor_key TEXT NOT NULL,session_key TEXT NOT NULL,PRIMARY KEY(archive_id,day,path,visitor_key,session_key));
`);}
const selections=[
  ['events','SELECT * FROM events WHERE ts<? ORDER BY id'],
  ['event_context','SELECT c.* FROM event_context c JOIN events e ON e.id=c.event_id WHERE e.ts<? ORDER BY c.event_id'],
  ['page_activity','SELECT a.* FROM page_activity a JOIN events e ON e.id=a.view_id WHERE e.ts<? ORDER BY a.view_id'],
] as const;
export function previewAnalyticsArchive(db:Database.Database,before:string,clock=Date.now()){
  const read=()=>readArchivePreview(db,before,clock);
  return db.inTransaction?read():db.transaction(read).deferred();
}
function readArchivePreview(db:Database.Database,before:string,clock:number){
  if(!validDay(before)||Date.parse(before+'T00:00:00Z')>clock-86400000)throw new WeavaError('归档截止日期使用 UTC，至少保留最近 24 小时明细。');
  const cutoff=before+'T00:00:00.000Z',hash=createHash('sha256');hash.update(cutoff);
  let payloadBytes=0;const counts:Record<string,number>={};
  for(const [table,sql] of selections){let count=0;hash.update(table);for(const row of db.prepare(sql).iterate(cutoff)){const value=JSON.stringify(row);payloadBytes+=Buffer.byteLength(value);hash.update(value);count++;}counts[table]=count;}
  const totals=db.prepare("SELECT COALESCE(SUM(kind='view'),0) views,COALESCE(SUM(kind='click'),0) clicks FROM events WHERE ts<?").get(cutoff) as {views:number;clicks:number};
  return {before,cutoff,review:hash.digest('hex'),events:counts.events,context:counts.event_context,activity:counts.page_activity,views:totals.views,clicks:totals.clicks,estimatedBytes:payloadBytes*2+65536};
}
export function archiveAnalytics(db:Database.Database,root:string,before:string,review:string,budgetBytes=1073741824,jobId?:string){
  const previous=db.prepare('SELECT id,path,bytes,events,views,clicks FROM analytics_archives WHERE review=? AND restored_at IS NULL').get(review) as {id:string;path:string;bytes:number;events:number;views:number;clicks:number}|undefined;
  if(previous)return {...previous,path:join(root,'archives','analytics',previous.id+'.sqlite')};
  const folder=join(root,'archives','analytics');mkdirSync(folder,{recursive:true});
  const id=randomUUID(),path=join(folder,id+'.sqlite');
  const plan=previewAnalyticsArchive(db,before);
    if(plan.review!==review)throw new WeavaError('待归档明细已变化，请重新预检。',409);
    if(!plan.events)throw new WeavaError('这个日期之前没有可归档明细。');
    if(plan.estimatedBytes>budgetBytes)throw new WeavaError('预计归档体积超过本次预算，请缩小日期范围或明确提高预算。');
    const disk=statfsSync(root);if(disk.bavail*disk.bsize<plan.estimatedBytes+67108864)throw new WeavaError('磁盘空间不足，未开始归档。',507);
    const archive=new Database(path);
    let sequence=0;
    try{
      archive.prepare('ATTACH DATABASE ? AS source').run(join(root,'analytics.sqlite'));
      archive.transaction(()=>{
        // All source reads share one WAL snapshot. Only the new archive is
        // writable while rows are copied, validated, grouped and hashed.
        sequence=(archive.prepare("SELECT COALESCE(MAX(seq),0) n FROM source.analytics_changes").get() as {n:number}).n;
        for(const [table,sql] of selections)archive.prepare('CREATE TABLE '+table+' AS '+sql.replaceAll(/\b(events|event_context|page_activity)\b/g,'source.$1')).run(plan.cutoff);
        archive.exec('CREATE TABLE metadata(version INTEGER,before_date TEXT,review TEXT);');
        archive.prepare('INSERT INTO metadata VALUES(1,?,?)').run(before,review);
      }).deferred();
      archive.exec('DETACH DATABASE source');if(archive.pragma('integrity_check',{simple:true})!=='ok')throw new WeavaError('归档文件完整性校验失败。');
      if(previewAnalyticsArchive(archive,before).review!==review)throw new WeavaError('待归档明细已变化，请重新预检。',409);
      archive.exec(`CREATE TABLE archive_days AS SELECT substr(ts,1,10) day,path,SUM(kind='view') views,SUM(kind='click') clicks,COUNT(DISTINCT CASE WHEN kind='view' THEN COALESCE(NULLIF(visitor,''),id) END) visitors,COUNT(DISTINCT CASE WHEN kind='view' THEN json_array(COALESCE(NULLIF(visitor,''),id),COALESCE(NULLIF(session,''),id)) END) sessions FROM events GROUP BY substr(ts,1,10),path;
        CREATE TABLE archive_visitors(day TEXT,path TEXT,visitor_key TEXT,PRIMARY KEY(day,path,visitor_key));
        CREATE TABLE archive_sessions(day TEXT,path TEXT,visitor_key TEXT,session_key TEXT,PRIMARY KEY(day,path,visitor_key,session_key));
        CREATE UNIQUE INDEX archive_event_id ON events(id);`);
      for(const scope of ["''",'path']){
        archive.exec(`INSERT OR IGNORE INTO archive_visitors SELECT substr(ts,1,10),${scope},COALESCE(NULLIF(visitor,''),id) FROM events WHERE kind='view' GROUP BY 1,2,3;
          INSERT OR IGNORE INTO archive_sessions SELECT substr(ts,1,10),${scope},COALESCE(NULLIF(visitor,''),id),COALESCE(NULLIF(session,''),id) FROM events WHERE kind='view' GROUP BY 1,2,3,4;`);
      }
    }finally{archive.close();}
    const hash=digestFile(path),bytes=statSync(path).size,createdAt=new Date().toISOString();
    if(bytes>budgetBytes)throw new WeavaError('归档体积超过本次预算，请缩小日期范围或明确提高预算。');
    db.prepare('ATTACH DATABASE ? AS prepared_archive').run(path);
    try{return db.transaction(()=>{
      const existing=db.prepare('SELECT id FROM analytics_archives WHERE review=? AND restored_at IS NULL').get(review) as {id:string}|undefined;
      if(existing)throw new WeavaError('相同明细已经归档，请刷新归档列表。',409);
      // The bounded change feed includes event, context and activity updates.
      // New visits after the cutoff can continue throughout preparation.
      const first=(db.prepare('SELECT MIN(seq) n FROM analytics_changes WHERE seq>?').get(sequence) as {n:number|null}).n;
      if((first!==null&&first>sequence+1)||db.prepare(`SELECT 1 FROM analytics_changes c LEFT JOIN events e ON e.id=c.id LEFT JOIN prepared_archive.events a ON a.id=c.id WHERE c.seq>? AND (e.ts<? OR a.id IS NOT NULL) LIMIT 1`).get(sequence,plan.cutoff))
        throw new WeavaError('待归档明细已变化，请重新预检。',409);
      db.prepare('INSERT INTO analytics_archive_days SELECT ?,* FROM prepared_archive.archive_days').run(id);
      db.prepare('INSERT INTO analytics_archive_visitors SELECT ?,* FROM prepared_archive.archive_visitors').run(id);
      db.prepare('INSERT INTO analytics_archive_sessions SELECT ?,* FROM prepared_archive.archive_sessions').run(id);
    db.prepare('DELETE FROM event_context WHERE event_id IN (SELECT id FROM events WHERE ts<?)').run(plan.cutoff);
    db.prepare('DELETE FROM page_activity WHERE view_id IN (SELECT id FROM events WHERE ts<?)').run(plan.cutoff);
    db.prepare('DELETE FROM events WHERE ts<?').run(plan.cutoff);
    db.prepare('INSERT INTO analytics_archives VALUES(?,?,?,?,?,?,?,?,?,?,NULL)').run(id,path,createdAt,before,review,hash,bytes,plan.events,plan.views,plan.clicks);
    return recordAnalyticsResult(db,jobId,{id,path,bytes,events:plan.events,views:plan.views,clicks:plan.clicks});
    }).immediate();}finally{db.exec('DETACH DATABASE prepared_archive');}
}
export function listAnalyticsArchives(db:Database.Database){return db.prepare('SELECT id,path,created_at createdAt,before_date before,bytes,events,views,clicks,restored_at restoredAt FROM analytics_archives ORDER BY created_at DESC').all() as {id:string;path:string;createdAt:string;before:string;bytes:number;events:number;views:number;clicks:number;restoredAt:string|null}[];}
export function archivedLifetime(db:Database.Database,path:string){
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='analytics_archives'").get())return null;
  if(!db.prepare('SELECT 1 FROM analytics_archives WHERE restored_at IS NULL LIMIT 1').get())return null;
  const totals=db.prepare('SELECT COALESCE(SUM(d.views),0) views,COALESCE(SUM(d.clicks),0) clicks FROM analytics_archive_days d JOIN analytics_archives a ON a.id=d.archive_id WHERE a.restored_at IS NULL'+(path?' AND d.path=?':'')).get(...(path?[path]:[])) as {views:number;clicks:number};
  const visitors=(db.prepare('SELECT COUNT(*) n FROM (SELECT visitor_key FROM analytics_visitors WHERE path=? UNION SELECT v.visitor_key FROM analytics_archive_visitors v JOIN analytics_archives a ON a.id=v.archive_id WHERE a.restored_at IS NULL AND v.path=?)').get(path,path) as {n:number}).n;
  const sessions=(db.prepare('SELECT COUNT(*) n FROM (SELECT visitor_key,session_key FROM analytics_session_paths WHERE path=? UNION SELECT v.visitor_key,v.session_key FROM analytics_archive_sessions v JOIN analytics_archives a ON a.id=v.archive_id WHERE a.restored_at IS NULL AND v.path=?)').get(path,path) as {n:number}).n;
  return {...totals,visitors,sessions};
}
export function archivedAnalyticsDays(db:Database.Database,start:string,end:string,page=1){
  if(!validDay(start)||!validDay(end)||start>end||!Number.isSafeInteger(page)||page<1)throw new WeavaError('汇总日期或页码无效。');
  const count=(db.prepare('SELECT COUNT(*) n FROM (SELECT d.day,d.path FROM analytics_archive_days d JOIN analytics_archives a ON a.id=d.archive_id WHERE a.restored_at IS NULL AND d.day>=? AND d.day<=? GROUP BY d.day,d.path)').get(start,end) as {n:number}).n;
  const items=db.prepare(`SELECT d.day,d.path,SUM(d.views) views,SUM(d.clicks) clicks,
    (SELECT COUNT(DISTINCT visitor_key) FROM analytics_archive_visitors v WHERE v.day=d.day AND v.path=d.path) visitors,
    (SELECT COUNT(*) FROM (SELECT DISTINCT visitor_key,session_key FROM analytics_archive_sessions v WHERE v.day=d.day AND v.path=d.path)) sessions
    FROM analytics_archive_days d JOIN analytics_archives a ON a.id=d.archive_id WHERE a.restored_at IS NULL AND d.day>=? AND d.day<=? GROUP BY d.day,d.path ORDER BY d.day DESC,d.path LIMIT 50 OFFSET ?`).all(start,end,(page-1)*50) as {day:string;path:string;views:number;clicks:number;visitors:number;sessions:number}[];
  return {start,end,page,pages:Math.ceil(count/50),total:count,items};
}
/** Verify delayed retries against the same archive catalog snapshot as the insert.
 * Current visits never open an archive. Only probed ids are read, via archive_event_id. */
export function archivedRetryIds(db:Database.Database,root:string,batch:any[],clock:number,windowMs:number) {
  const seen=new Set<string>();
  const delayed=batch.filter(item=>item&&['view','click','event'].includes(item.kind)&&/^[\w-]{10,100}$/.test(item.id??''))
    .map(item=>({id:String(item.id),ts:Date.parse(item.ts)}))
    .filter(row=>row.ts>=clock-windowMs && row.ts<=clock-86400000);
  if(!delayed.length)return seen;
  const first=new Date(Math.min(...delayed.map(row=>row.ts))).toISOString().slice(0,10);
  const archives=db.prepare('SELECT id,before_date FROM analytics_archives WHERE restored_at IS NULL AND before_date>?').all(first) as {id:string;before_date:string}[];
  for(const {id,before_date} of archives) {
    if(!/^[a-f0-9-]{36}$/.test(id))throw new WeavaError('统计归档编号无效。');
    const ids=delayed.filter(row=>row.ts<Date.parse(before_date+'T00:00:00Z')&&!seen.has(row.id)).map(row=>row.id);
    if(!ids.length)continue;
    const archive=new Database(join(root,'archives','analytics',id+'.sqlite'),{readonly:true,fileMustExist:true});
    try{
      const find=archive.prepare('SELECT 1 FROM events WHERE id=?');
      for(const eventId of ids)if(find.get(eventId))seen.add(eventId);
    }finally{archive.close();}
  }
  return seen;
}
export function restoreAnalyticsArchive(db:Database.Database,root:string,id:string,jobId?:string){
  const row=db.prepare('SELECT * FROM analytics_archives WHERE id=?').get(id) as {id:string;path:string;hash:string;restored_at:string|null}|undefined;
  if(!row)throw new WeavaError('统计归档不存在。',404);if(row.restored_at)return {id,restored:true};
  const path=analyticsFile(root,id,row.hash);
  db.prepare('ATTACH DATABASE ? AS archived_stats').run(path);
  try{return db.transaction(()=>{
    const conflict=db.prepare(`SELECT 1 FROM archived_stats.events a JOIN events e ON a.id=e.id
 WHERE (a.kind,a.ts,a.path,a.visitor,a.session,a.url,a.label,a.zone,a.referrer,a.release_id)
 IS NOT (e.kind,e.ts,e.path,e.visitor,e.session,e.url,e.label,e.zone,e.referrer,e.release_id) LIMIT 1`).get();
 if(conflict)throw new WeavaError('归档与当前明细存在重复编号，未覆盖当前数据。',409);
    db.exec(`INSERT OR IGNORE INTO events SELECT * FROM archived_stats.events;
 INSERT OR IGNORE INTO event_context SELECT * FROM archived_stats.event_context;
 INSERT INTO page_activity SELECT * FROM archived_stats.page_activity WHERE true ON CONFLICT(view_id) DO UPDATE SET
 last_seen=MAX(last_seen,excluded.last_seen),active_ms=MAX(active_ms,excluded.active_ms),scroll=MAX(scroll,excluded.scroll),
 closed=CASE WHEN last_seen<excluded.last_seen THEN excluded.closed ELSE closed END;`);
    db.prepare('DELETE FROM analytics_archive_visitors WHERE archive_id=?').run(id);db.prepare('DELETE FROM analytics_archive_sessions WHERE archive_id=?').run(id);
    db.prepare("UPDATE analytics_archives SET restored_at=?,review=review||':restored:'||id WHERE id=?").run(new Date().toISOString(),id);return recordAnalyticsResult(db,jobId,{id,restored:true});
  }).immediate();}finally{db.exec('DETACH DATABASE archived_stats');}
}
