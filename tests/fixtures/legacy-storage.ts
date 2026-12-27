import type Database from 'better-sqlite3';
import {pageSize,readCatalog} from '../../packages/core/src/publication-pages.ts';
import {SCHEMA_VERSION} from '../../packages/core/src/schema-version.ts';
import {randomBytes,scryptSync} from 'node:crypto';

/** Restore historical structures, not merely their migration ledger.
 * New migrations must extend this fixture before it can claim to represent an old database. */
export function legacyStorage(db:Database.Database,version:3|5|11|13|16|17|18|21,ownerPassword?:string){
  if(SCHEMA_VERSION!==22)throw new Error('Update the historical storage fixture for the new migration.');
  db.transaction(()=>{
    for(const [table,fields] of [
      ['publication_members',`x.object_key,x.entry_id,s.page_no*${pageSize}+s.slot`],
      ['published_entry_revisions','x.entry_id,x.revision'],
      ['publication_entry_media','x.entry_id,x.path'],
      ['public_media_paths','x.path'],
    ])db.exec(`INSERT OR IGNORE INTO ${table} SELECT s.release_id,${fields} FROM ${table} x
        JOIN publication_sources s ON s.source=x.release_id WHERE s.source GLOB '@*';
        DELETE FROM ${table} WHERE release_id GLOB '@*';`);
    db.exec('DROP VIEW current_entry_revisions; DROP VIEW publication_sources; DROP TABLE publication_release_pages; DROP TABLE publication_page_units; DROP INDEX published_revision_entry; DROP INDEX publication_path_owner;');
    db.exec(`DROP INDEX one_publication; DROP INDEX one_running_publication; DROP INDEX one_pending_application;
      CREATE UNIQUE INDEX one_publication ON jobs(operation) WHERE operation='publish' AND status IN ('queued','running');`);
    if(version===21){
      db.prepare('DELETE FROM schema_migrations WHERE version>?').run(version);
      return;
    }
    const owner=db.prepare("SELECT value FROM state WHERE key='owner'").get() as {value:string}|undefined;
    if(owner?.value.startsWith('scrypt$')){
      if(ownerPassword===undefined)throw new Error('Supply the fixture password to restore its historical hash.');
      const salt=randomBytes(16).toString('hex');
      db.prepare("UPDATE state SET value=? WHERE key='owner'").run(salt+':'+scryptSync(ownerPassword,salt,64).toString('hex'));
    }
    db.exec("UPDATE publication_entry_projections SET display=json_remove(display,'$.collections')");
    db.exec('DROP TABLE publication_catalog_entries; DROP TABLE publication_catalog_items; DROP TABLE publication_catalogs;');
    if(version===18){
      db.exec(`CREATE TABLE publication_catalogs(key TEXT PRIMARY KEY REFERENCES publication_objects(key) ON DELETE CASCADE);
        CREATE TABLE publication_catalog_entries(catalog_key TEXT NOT NULL REFERENCES publication_catalogs(key) ON DELETE CASCADE,id TEXT NOT NULL,entry_key TEXT NOT NULL,kind TEXT NOT NULL,type TEXT NOT NULL,author TEXT NOT NULL,search TEXT NOT NULL,metadata TEXT NOT NULL,indexable INTEGER NOT NULL,visibility TEXT NOT NULL,title TEXT COLLATE NOCASE NOT NULL,updated_at TEXT NOT NULL,published_at TEXT NOT NULL,PRIMARY KEY(catalog_key,id));
        CREATE INDEX publication_catalog_entry_key ON publication_catalog_entries(catalog_key,entry_key,id);
        CREATE INDEX publication_catalog_visibility ON publication_catalog_entries(catalog_key,kind,visibility);`);
      for(const [name,column]of [['title','title COLLATE NOCASE'],['updated','updated_at'],['date','published_at']])for(const direction of ['ASC','DESC'])for(const kind of [false,true])db.exec(`CREATE INDEX publication_catalog_${name}_${direction.toLowerCase()}${kind?'_kind':''} ON publication_catalog_entries(catalog_key,${kind?'kind,':''}${column} ${direction},id)`);
      const catalog=db.prepare('INSERT INTO publication_catalogs VALUES(?)'),insert=db.prepare('INSERT INTO publication_catalog_entries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
      for(const row of db.prepare("SELECT key,data FROM publication_objects WHERE kind='catalog'").all() as {key:string;data:string}[]){catalog.run(row.key);for(const item of readCatalog(db,row.data)){const e=item.summary;insert.run(row.key,e.id,item.key,e.kind,e.type??'post',e.author??'',(e.title+' '+e.description).normalize('NFKC').toLowerCase(),JSON.stringify(e),e.indexable?1:0,e.visibility??'public',e.title,e.updatedAt??'',e.publishedAt??'');}}
    }else db.exec('DROP TRIGGER publication_projection_delete; DROP TABLE publication_collection_fts; DROP TABLE publication_entry_projections; DROP INDEX media_list_order; DROP INDEX media_list_kind_order; DROP INDEX media_list_group_order;');
    if(version<17)db.exec('DROP TABLE site_events; DROP TABLE event_consumers;');
    if(version<16)db.exec('DROP INDEX schedule_entry_status');
    if(version<15)db.exec('DROP TABLE staged_requests; DROP TABLE archived_publication_objects; DROP TABLE publication_due; ALTER TABLE media_uploads DROP COLUMN sha256; ALTER TABLE media_uploads DROP COLUMN verified;');
    if(version<14){
      db.prepare("UPDATE entry_list SET summary=json_remove(summary,'$.cover')").run();
    }
    if(version<13)db.exec('DROP TABLE comment_likes');
    if(version<11)db.exec('DROP INDEX revision_data_bytes;DROP INDEX release_data_bytes;DROP INDEX publication_object_bytes');
    if(version<10){db.exec('DROP TRIGGER reference_revision_delete;DROP TRIGGER reference_record_delete;DROP TRIGGER reference_release_delete;DROP TABLE authored_media_refs;DROP TABLE authored_layout_edges;DROP TABLE revision_media_refs;DROP TABLE publication_entry_media');db.prepare("DELETE FROM state WHERE key='media-reference-revision'").run();}
    if(version<9)db.exec('DROP TABLE media_uploads');
    if(version<8)db.exec('DROP INDEX jobs_status;DROP INDEX records_scheduled_due;DROP INDEX jobs_operation_status;DROP TABLE publication_candidates;DROP TABLE publication_search_sources');
    if(version<7)db.exec('DROP TABLE owner_security_events;DROP TABLE owner_auth_failures');
    if(version<6)db.exec('DROP TABLE owner_sessions;DROP TABLE comment_threads');
    if(version<4){
      if(db.prepare("SELECT 1 FROM article_comments WHERE status='pending'").get())throw new Error('Pending comments cannot be represented by a version-three fixture.');
      db.exec(`DROP INDEX comments_entry;DROP INDEX comments_reader;DROP INDEX comments_network;ALTER TABLE article_comments RENAME TO article_comments_latest;
        CREATE TABLE article_comments(id TEXT PRIMARY KEY,entry_id TEXT NOT NULL,reader_key TEXT NOT NULL,network_key TEXT NOT NULL,client_id TEXT NOT NULL,author TEXT NOT NULL,body TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('visible','hidden')),created_at TEXT NOT NULL,UNIQUE(entry_id,reader_key,client_id));
        INSERT INTO article_comments SELECT * FROM article_comments_latest;DROP TABLE article_comments_latest;
        CREATE INDEX comments_entry ON article_comments(entry_id,status,created_at);CREATE INDEX comments_reader ON article_comments(reader_key,created_at);CREATE INDEX comments_network ON article_comments(network_key,created_at);`);
    }
    db.prepare('DELETE FROM schema_migrations WHERE version>?').run(version);
  }).immediate();
}
