import type Database from 'better-sqlite3';
import type {Release,ContentQuery,PublishedEntry} from '@weava/contracts';

import {publishedMetadata,releaseCatalog} from './release-reader.ts';
import {releaseIndex} from './release-index.ts';
import {tokens} from './documents.ts';
import {validateQueryFields,paginate,queryOrder,contentSqlFilters} from './query-rules.ts';
const releaseIds=new WeakMap<Release,number>();let nextReleaseId=0;
function releaseId(release:Release){let id=releaseIds.get(release);if(id===undefined){id=++nextReleaseId;releaseIds.set(release,id);}return id;}
function catalog(db:Database.Database,release:Release){
  const binding=releaseCatalog(release);
  const stored=binding?.db===db&&binding.persisted?db.prepare('SELECT id FROM publication_catalogs WHERE key=?').get(binding.key) as {id:number}|undefined:undefined;
  if(stored)return {table:'publication_catalog_entries',key:stored.id,publicOnly:binding!.publicOnly};
  db.exec('CREATE TEMP TABLE IF NOT EXISTS weava_public_catalog_state(release INTEGER NOT NULL)');
  const identity=releaseId(release);
  if((db.prepare('SELECT release FROM weava_public_catalog_state').get() as {release:number}|undefined)?.release===identity)return {table:'weava_public_catalog',key:'',publicOnly:false};
  db.transaction(()=>{
    db.exec(`DROP TABLE IF EXISTS temp.weava_public_catalog;CREATE TEMP TABLE weava_public_catalog(id TEXT PRIMARY KEY,kind TEXT,type TEXT,author TEXT,search TEXT,metadata TEXT,indexable INTEGER,title TEXT COLLATE NOCASE,updated_at TEXT,published_at TEXT);
      CREATE INDEX temp.weava_public_kind ON weava_public_catalog(kind,type);`);
    const insert=db.prepare('INSERT INTO weava_public_catalog VALUES(?,?,?,?,?,?,?,?,?,?)');
    for(const entry of release.entries)insert.run(entry.id,entry.kind,entry.type,entry.author??'',(entry.title+' '+entry.description).normalize('NFKC').toLowerCase(),JSON.stringify(publishedMetadata(entry)),entry.indexable?1:0,entry.title,entry.updatedAt??'',entry.publishedAt??'');
    db.exec('DELETE FROM weava_public_catalog_state');db.prepare('INSERT INTO weava_public_catalog_state VALUES(?)').run(identity);
  })();
  return {table:'weava_public_catalog',key:'',publicOnly:false};
}
/** Query only metadata and the requested result page; content bodies remain lazy. */
export function queryPublicCatalog(db:Database.Database,release:Release,input:ContentQuery,search=false){
  const read=()=>readPublicCatalog(db,release,input,search);
  return db.inTransaction?read():db.transaction(read)();
}
function readPublicCatalog(db:Database.Database,release:Release,input:ContentQuery,search:boolean){
  const page=input.page??1,pageSize=input.pageSize??24;paginate([],page,pageSize);validateQueryFields(input,release.types);
  const order=queryOrder(input.sort);
  const target=catalog(db,release);
  const persisted=target.table==='publication_catalog_entries',metadata=persisted?'p':'c';
  const {clauses,args}=contentSqlFilters({...input,kind:input.kind??(search?undefined:'content'),query:search?undefined:input.query},release.terms??[],{kind:'c.kind',type:metadata+'.type',author:metadata+'.author',search:metadata+'.search',metadata:metadata+'.metadata',fields:`json_extract(${metadata}.metadata,'$.fields')`});
  if(target.key){clauses.unshift('c.catalog_id=?');args.unshift(target.key);}
  if(target.publicOnly)clauses.push("c.visibility<>'private'");
  if(search)clauses.push(`${metadata}.indexable=1 AND NOT (c.kind='page' AND json_extract(${metadata}.metadata,'$.path') GLOB '*/page/[0-9]*/*')`);
  if(search&&input.query?.trim()){
    const terms=tokens(input.query).split(' ').filter(Boolean);
    if(!terms.length)return {items:[] as PublishedEntry[],page,pageSize,total:0,pages:0};
    const match=terms.map(term=>'"'+term.replaceAll('"','')+'"').join(' AND ');
    {
      db.exec('CREATE TEMP TABLE IF NOT EXISTS weava_public_match_state(release INTEGER NOT NULL,query TEXT NOT NULL)');
      const old=db.prepare('SELECT release,query FROM weava_public_match_state').get() as {release:number;query:string}|undefined;
      const identity=releaseId(release);
      if(old?.release!==identity||old.query!==match){
        db.transaction(()=>{db.exec('CREATE TEMP TABLE IF NOT EXISTS weava_public_matches(id TEXT PRIMARY KEY,score REAL NOT NULL);DELETE FROM weava_public_matches;');
          db.prepare('INSERT OR IGNORE INTO weava_public_matches SELECT m.entry_id,bm25(publication_fts) FROM publication_fts f JOIN publication_members m ON m.object_key=f.object_key JOIN publication_sources s ON s.source=m.release_id WHERE publication_fts MATCH ? AND s.release_id=?').run(match,release.id);})();
        db.exec('DELETE FROM weava_public_match_state');db.prepare('INSERT INTO weava_public_match_state VALUES(?,?)').run(identity,match);
      }
      clauses.push('c.id IN (SELECT id FROM weava_public_matches)');
    }
  }
  const where=clauses.length?' WHERE '+clauses.join(' AND '):'';
  const needsMetadata=search||!!(input.type||input.author||input.query||input.category||input.tag||Object.keys(input.fields??{}).length);
  const from=' FROM '+target.table+' c'+(persisted&&needsMetadata?' JOIN publication_catalog_items p ON p.row=c.entry_row':'');
  const total=(db.prepare('SELECT COUNT(*) n'+from+where).get(...args) as {n:number}).n;
  const relevance = search && !!input.query?.trim() && (!input.sort || input.sort === 'relevance');
  const column=order.field==='title'?'title COLLATE NOCASE':order.field==='updatedAt'?'updated_at':'published_at';
  if(target.table==='weava_public_catalog')db.exec(`CREATE INDEX IF NOT EXISTS temp.weava_public_order_${order.field}_${order.direction===1?'asc':'desc'} ON weava_public_catalog(kind,${column} ${order.direction===1?'ASC':'DESC'},id)`);
  const sorting = relevance ? "CASE WHEN c.kind='content' THEN 0 ELSE 1 END,CASE WHEN instr(lower(c.title),?)>0 THEN 0 ELSE 1 END,(SELECT score FROM weava_public_matches WHERE id=c.id),c.published_at DESC,c.id" : 'c.'+column+' '+(order.direction===1?'ASC':'DESC')+',c.id';
  const rows=db.prepare('SELECT c.id'+from+where+' ORDER BY '+sorting+' LIMIT ? OFFSET ?').all(...args,...(relevance?[input.query!.normalize('NFKC').toLowerCase()]:[]),pageSize,(page-1)*pageSize) as {id:string}[];
  const entries=releaseIndex(release).byId;return {items:rows.map(row=>entries.get(row.id)!),page,pageSize,total,pages:Math.ceil(total/pageSize)};
}
