import type Database from 'better-sqlite3';
import type {Block,PublishedEntry,Release} from '@weava/contracts';
import {plain,renderDocument} from './documents.ts';
import {contentCover} from './entry-cover.ts';
import {readCatalog} from './publication-pages.ts';
import {releaseCatalog} from './release-reader.ts';
import {WeavaError} from '@weava/contracts';

export interface PublishedDisplay {
  bodyCover:string;
  readMinutes:number;
  hasVideo:boolean;
  hasFaq:boolean;
  source:PublishedEntry['source'];
  collections:{id:string;props:Block['props']}[];
}
export function entryProjection(entry:PublishedEntry){
  const html=entry.html??renderDocument(entry.document);
  const source=entry.source;
  const display:PublishedDisplay={bodyCover:contentCover(entry),readMinutes:Math.max(1,Math.ceil((html.length||500)/500)),hasVideo:/<video\b/i.test(html),hasFaq:/\bdata-weava-faq\b/i.test(html),
    source:source?{siteInfoRole:source.siteInfoRole,wordpressSeo:source.wordpressSeo,wordpressArchive:source.wordpressArchive}:undefined,
    collections:entry.blocks.filter(block=>block.type==='collection').map(({id,props})=>({id,props}))};
  return {display,text:(entry.title+' '+entry.description+' '+plain(html)).normalize('NFKC').toLowerCase()};
}

/** Immutable projections are shared by releases and removed with their source object. */
export function publicationCatalogSchema(db:Database.Database){
  db.exec(`CREATE TABLE IF NOT EXISTS publication_entry_projections(key TEXT PRIMARY KEY REFERENCES publication_objects(key) ON DELETE CASCADE,display TEXT NOT NULL,text TEXT NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS publication_collection_fts USING fts5(key UNINDEXED,text,tokenize='trigram');
    CREATE TRIGGER IF NOT EXISTS publication_projection_delete AFTER DELETE ON publication_entry_projections BEGIN DELETE FROM publication_collection_fts WHERE rowid=OLD.rowid; END;
    CREATE TABLE IF NOT EXISTS publication_catalogs(id INTEGER PRIMARY KEY,key TEXT NOT NULL UNIQUE REFERENCES publication_objects(key) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS publication_catalog_items(row INTEGER PRIMARY KEY,key TEXT NOT NULL UNIQUE REFERENCES publication_objects(key) ON DELETE CASCADE,type TEXT NOT NULL,author TEXT NOT NULL,search TEXT NOT NULL,metadata TEXT NOT NULL,indexable INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS publication_catalog_entries(catalog_id INTEGER NOT NULL REFERENCES publication_catalogs(id) ON DELETE CASCADE,id TEXT NOT NULL,entry_row INTEGER NOT NULL REFERENCES publication_catalog_items(row) ON DELETE CASCADE,kind TEXT NOT NULL,visibility TEXT NOT NULL,title TEXT COLLATE NOCASE NOT NULL,updated_at TEXT NOT NULL,published_at TEXT NOT NULL,PRIMARY KEY(catalog_id,id));
    CREATE INDEX IF NOT EXISTS publication_catalog_entry_key ON publication_catalog_entries(catalog_id,entry_row,id);
    CREATE INDEX IF NOT EXISTS publication_catalog_visibility ON publication_catalog_entries(catalog_id,kind,visibility);`);
  for(const [name,column]of [['title','title COLLATE NOCASE'],['updated','updated_at'],['date','published_at']])
    for(const direction of ['ASC','DESC'])for(const kind of [false,true])
      db.exec(`CREATE INDEX IF NOT EXISTS publication_catalog_${name}_${direction.toLowerCase()}${kind?'_kind':''} ON publication_catalog_entries(catalog_id,${kind?'kind,':''}${column} ${direction},id)`);
}
export function writeEntryProjection(db:Database.Database,key:string,value:ReturnType<typeof entryProjection>){
  const inserted=db.prepare('INSERT OR IGNORE INTO publication_entry_projections VALUES(?,?,?)').run(key,JSON.stringify(value.display),value.text);
  if(inserted.changes)db.prepare('INSERT INTO publication_collection_fts(rowid,key,text) VALUES(?,?,?)').run(inserted.lastInsertRowid,key,value.text);
}
/** All JSON and text preparation stays outside the publication write transaction. */
export function prepareCatalog(db:Database.Database,key:string,catalog:{key:string;summary:any}[]){
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='publication_catalog_items'").get())return;
  const known=db.prepare('SELECT 1 FROM publication_catalog_items WHERE key=?');
  const base=(db.prepare('SELECT key FROM publication_catalogs WHERE id=1').get() as {key:string}|undefined)?.key;
  const previous=new Map((db.prepare('SELECT c.id,m.key FROM publication_catalog_entries c JOIN publication_catalog_items m ON m.row=c.entry_row WHERE c.catalog_id=1').all() as {id:string;key:string}[]).map(item=>[item.id,item.key]));
  const entries=catalog.map(item=>{const e=item.summary,same=previous.get(e.id)===item.key;previous.delete(e.id);
    const serialize=()=>[item.key,e.type??'post',e.author??'',(e.title+' '+e.description).normalize('NFKC').toLowerCase(),JSON.stringify(e),e.indexable?1:0] as [string,string,string,string,string,number];
    const prepared=same?undefined:serialize();
    return {
    same,
    known:same||!!known.get(item.key),
    metadata:()=>prepared??serialize(),
    order:[e.id,e.kind,e.visibility??'public',e.title,e.updatedAt??'',e.publishedAt??'',item.key] as [string,string,string,string,string,string,string],
  };});
  return {key,base,removed:[...previous.keys()],entries};
}
export function writeCatalog(db:Database.Database,prepared:ReturnType<typeof prepareCatalog>){
  if(!prepared)return;
  const current=(db.prepare('SELECT key FROM publication_catalogs WHERE id=1').get() as {key:string}|undefined)?.key;
  if(current===prepared.key)return;
  // Only the selected public snapshot needs permanent ordering indexes. Older
  // releases keep their immutable catalogs and use the bounded query fallback.
  const reuse=current===prepared.base;
  if(!reuse)db.prepare('DELETE FROM publication_catalog_entries WHERE catalog_id=1').run();
  db.prepare('INSERT INTO publication_catalogs(id,key) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET key=excluded.key').run(prepared.key);
  const insertMetadata=db.prepare('INSERT OR IGNORE INTO publication_catalog_items(key,type,author,search,metadata,indexable) VALUES(?,?,?,?,?,?)');
  const insert=db.prepare('INSERT INTO publication_catalog_entries(catalog_id,id,entry_row,kind,visibility,title,updated_at,published_at) SELECT ?,?,row,?,?,?,?,? FROM publication_catalog_items WHERE key=?');
  const remove=db.prepare('DELETE FROM publication_catalog_entries WHERE catalog_id=1 AND id=?');
  if(reuse)for(const id of prepared.removed)remove.run(id);
  for(const item of prepared.entries){
    if(reuse&&item.same)continue;
    remove.run(item.order[0]);
    if(!item.known)insertMetadata.run(...item.metadata());
    if(!insert.run(1,...item.order).changes){
      // History maintenance can remove a previously known derivative between
      // preparation and commit. Recreate it from the already serialized value.
      insertMetadata.run(...item.metadata());
      if(!insert.run(1,...item.order).changes)throw new WeavaError('无法建立公开版本目录。');
    }
  }
}
export function migratePublicationCatalog(db:Database.Database){
  const columns=db.pragma('table_info(publication_catalog_entries)') as {name:string}[];
  if(columns.some(column=>column.name==='catalog_key'))db.exec('DROP TABLE publication_catalog_entries;DROP TABLE publication_catalogs');
  publicationCatalogSchema(db);
  const known=db.prepare('SELECT 1 FROM publication_entry_projections WHERE key=?');
  for(const kind of ['entry']){
    let after=0;
    for(;;){
      // FTS writes cannot run while this connection owns an active iterator.
      // Bounded batches also avoid materializing all historical bodies at once.
      const rows=db.prepare('SELECT rowid seq,key,data FROM publication_objects WHERE kind=? AND rowid>? ORDER BY rowid LIMIT 64').all(kind,after) as {seq:number;key:string;data:string}[];
      if(!rows.length)break;
      for(const row of rows)if(!known.get(row.key))writeEntryProjection(db,row.key,entryProjection(JSON.parse(row.data)));
      after=rows.at(-1)!.seq;
    }
  }
  const hasReleases=db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name IN ('state','releases')").get() as {n:number};
  const selected=hasReleases.n===2?db.prepare("SELECT json_extract(data,'$.catalogKey') key FROM releases WHERE id=(SELECT value FROM state WHERE key='release')").get() as {key:string}|undefined:undefined;
  const current=selected?.key?db.prepare("SELECT key,data FROM publication_objects WHERE key=? AND kind='catalog'").get(selected.key):db.prepare("SELECT key,data FROM publication_objects WHERE kind='catalog' ORDER BY rowid DESC LIMIT 1").get();
  if(current){const row=current as {key:string;data:string};writeCatalog(db,prepareCatalog(db,row.key,readCatalog(db,row.data)));}
}

/** Add navigation data to existing derivatives without changing immutable objects. */
export function migrateCollectionProjections(db:Database.Database){
  db.exec(`UPDATE publication_entry_projections SET display=json_set(display,'$.collections',json((
    SELECT json_group_array(json_object('id',json_extract(b.value,'$.id'),'props',json_extract(b.value,'$.props')))
    FROM publication_objects o,json_each(o.data,'$.blocks') b
    WHERE o.key=publication_entry_projections.key AND json_extract(b.value,'$.type')='collection'
  ))) WHERE json_type(display,'$.collections') IS NULL`);
}

/** Trigram candidates plus exact substring checks preserve short-word and Unicode semantics. */
export function collectionTextMatches(release:Release,words:string[]):Set<string>|undefined{
  const binding=releaseCatalog(release);if(!binding?.persisted)return;
  const read=()=>readCollectionMatches(binding.db,binding.key,words);
  return binding.db.inTransaction?read():binding.db.transaction(read)();
}
function readCollectionMatches(db:Database.Database,key:string,words:string[]){
  if(!db.prepare('SELECT 1 FROM publication_objects WHERE key=?').get(key))return;
  const indexed=words.filter(word=>[...word].length>=3);
  const active=db.prepare('SELECT id FROM publication_catalogs WHERE key=?').get(key) as {id:number}|undefined;
  const args:any[]=active?[active.id]:[];
  let from='publication_catalog_entries c JOIN publication_catalog_items m ON m.row=c.entry_row JOIN publication_entry_projections p ON p.key=m.key';
  const where:string[]=[];
  if(active)where.push('c.catalog_id=?');
  else{
    // Historical catalogs need an indexed membership relation too. SQLite can
    // populate it directly from the immutable JSON without fetching any bodies.
    db.exec('CREATE TEMP TABLE IF NOT EXISTS weava_collection_catalog(object_key TEXT PRIMARY KEY,id TEXT NOT NULL);CREATE TEMP TABLE IF NOT EXISTS weava_collection_state(key TEXT NOT NULL)');
    if((db.prepare('SELECT key FROM weava_collection_state').get() as {key:string}|undefined)?.key!==key){
      db.exec('DELETE FROM weava_collection_catalog;DELETE FROM weava_collection_state');
      db.prepare("INSERT INTO weava_collection_catalog SELECT json_extract(value,'$.key'),json_extract(value,'$.summary.id') FROM json_each((SELECT data FROM publication_objects WHERE key=?))").run(key);
      db.prepare('INSERT INTO weava_collection_state VALUES(?)').run(key);
    }
    from='weava_collection_catalog c JOIN publication_entry_projections p ON p.key=c.object_key';
  }
  if(indexed.length){
    from+=' JOIN publication_collection_fts ON publication_collection_fts.rowid=p.rowid';
    where.push('publication_collection_fts MATCH ?');args.push(indexed.map(word=>'"'+word.replaceAll('"','""')+'"').join(' AND '));
  }
  for(const word of words){where.push('instr(p.text,?)>0');args.push(word);}
  return new Set((db.prepare('SELECT c.id FROM '+from+(where.length?' WHERE '+where.join(' AND '):'')).all(...args) as {id:string}[]).map(row=>row.id));
}
