import type {CatalogLocation} from './release-reader.ts';
import type Database from 'better-sqlite3';
import {digest} from '../../runtime-common/src/identity.ts';
import {expandCatalog} from '../../runtime-common/src/catalog-pages.ts';

export function pageSchema(db:Database.Database) {
  // Existing per-release rows keep their original namespace. New immutable
  // units have a distinct prefix and are referenced through shared pages.
  db.exec(`
    CREATE TABLE IF NOT EXISTS publication_page_units(
      page_key TEXT NOT NULL, slot INTEGER NOT NULL, unit_key TEXT NOT NULL,
      PRIMARY KEY(page_key,slot)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS publication_unit_pages ON publication_page_units(unit_key,page_key);
    CREATE TABLE IF NOT EXISTS publication_release_pages(
      release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
      page_no INTEGER NOT NULL,page_key TEXT NOT NULL, PRIMARY KEY(release_id,page_no)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS publication_page_owners ON publication_release_pages(page_key,release_id);
    CREATE INDEX IF NOT EXISTS published_revision_entry ON published_entry_revisions(entry_id,release_id);
    CREATE INDEX IF NOT EXISTS publication_path_owner ON public_media_paths(path,release_id);
    CREATE VIEW IF NOT EXISTS publication_sources AS
      SELECT p.release_id,u.unit_key AS source,p.page_no,u.slot
      FROM publication_release_pages p JOIN publication_page_units u USING(page_key)
      UNION ALL SELECT id,id,0,0 FROM releases
      UNION ALL SELECT value,value,0,0 FROM state WHERE key='release' AND NOT EXISTS(SELECT 1 FROM releases WHERE id=state.value);
    CREATE VIEW IF NOT EXISTS current_entry_revisions AS
      SELECT r.entry_id,r.revision FROM publication_sources s
      JOIN published_entry_revisions r ON r.release_id=s.source
      WHERE s.release_id=(SELECT value FROM state WHERE key='release');
  `);
}
export function hasPageSchema(db:Database.Database){
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='publication_release_pages'").get();
}

export const pageSize=32;
export interface IndexPage {key:string; start:number; units:string[]}
/** Preserve existing page boundaries on withdrawal. A removed article must
 * not force every subsequent page to reserialize and change identity. */
export function indexPages(items:string[],locations:(CatalogLocation|undefined)[]):IndexPage[]{
  const pages:IndexPage[]=[];
  for(let start=0;start<items.length;){
    let end=start+1;
    while(end<items.length && end-start<pageSize && locations[end]?.slot!==0)end++;
    const units=items.slice(start,end);
    pages.push({key:digest(units),start,units});
    start=end;
  }
  return pages;
}

export function attachPages(db:Database.Database, releaseId:string, pages:IndexPage[], write:(index:number,unit:string)=>void) {
  const exists=db.prepare('SELECT 1 FROM publication_page_units WHERE page_key=? LIMIT 1');
  const hasUnit=db.prepare('SELECT 1 FROM publication_members WHERE release_id=? LIMIT 1');
  const insert=db.prepare('INSERT INTO publication_page_units VALUES(?,?,?)');
  const link=db.prepare('INSERT INTO publication_release_pages VALUES(?,?,?)');
  for(const [position,page] of pages.entries()){
    if(!exists.get(page.key)){
      for(const [slot,unit] of page.units.entries()){
        if(!hasUnit.get(unit))write(page.start+slot,unit);
        insert.run(page.key,slot,unit);
      }
    }
    link.run(releaseId,position,page.key);
  }
}

export function prunePages(db:Database.Database){
  db.exec(`DELETE FROM publication_page_units WHERE NOT EXISTS
    (SELECT 1 FROM publication_release_pages p WHERE p.page_key=publication_page_units.page_key)`);
  for(const table of ['publication_members','public_media_paths','publication_entry_media','published_entry_revisions'])
    db.exec(`DELETE FROM ${table} WHERE release_id GLOB '@*' AND NOT EXISTS
      (SELECT 1 FROM publication_page_units u WHERE u.unit_key=${table}.release_id)`);
}

export function readCatalog(db:Database.Database,data:string){
  const read=db.prepare('SELECT data FROM publication_objects WHERE key=?');
  return expandCatalog<any>(JSON.parse(data),key=>{
    const row=read.get(key) as {data:string}|undefined;
    if(!row)throw new Error('发布目录页不存在。'+key);
    return JSON.parse(row.data);
  });
}
