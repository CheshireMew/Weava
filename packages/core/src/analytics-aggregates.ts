import type Database from 'better-sqlite3';

const columns=['events','views','visitors','sessions','clicks','active_ms'];
interface GroupedRows {sql:string;group:string;keys?:{scope:string;bucket:string;period:number};sessionCounts?:boolean}
type MetricRows=string|GroupedRows|GroupedRows[];
function aggregate(rows:MetricRows):string{
 if(Array.isArray(rows))return rows.map(aggregate).join(' UNION ALL ');
 const sql=typeof rows==='string'?rows:rows.sql,group=typeof rows==='string'?'scope,bucket,period':rows.group;
 const keys=typeof rows==='string'?undefined:rows.keys;
 const identity=keys?`'${keys.scope.replaceAll("'","''")}' scope,'${keys.bucket.replaceAll("'","''")}' bucket,${keys.period} period`:'scope,bucket,period';
 const sessions=typeof rows!=='string'&&rows.sessionCounts===false?'0':"COUNT(DISTINCT session) FILTER(WHERE kind='view')";
 return `SELECT ${identity},COUNT(*) FILTER(WHERE changed) events,
 COUNT(*) FILTER(WHERE changed AND kind='view') views,COUNT(DISTINCT visitor) FILTER(WHERE kind='view') visitors,
 ${sessions} sessions,COUNT(*) FILTER(WHERE changed AND kind='click') clicks,
 COALESCE(SUM(CASE WHEN changed AND kind='view' THEN active_ms ELSE 0 END),0) active_ms FROM (${sql})${group?' GROUP BY '+group:''}`;}

/** Capture only affected visitors before changing the range. Comparing their
 * complete old/new memberships gives exact distinct counts without keeping a
 * second full event copy or one reference row per visitor/day/page. */
export function captureGroupedMetrics(db:Database.Database,name:string,rows:MetricRows){
 db.exec(`DROP TABLE IF EXISTS temp.${name}_before;CREATE TEMP TABLE ${name}_before AS ${aggregate(rows)}`);
}
export function refreshGroupedMetrics(db:Database.Database,name:string,rows:MetricRows,rebuild:boolean,changedIds?:string){
 const totals=name+'_totals';
 if(rebuild){
  db.exec(`DROP TABLE IF EXISTS temp.${totals};CREATE TEMP TABLE ${totals}(scope TEXT,bucket TEXT,period INTEGER,events INTEGER,views INTEGER,visitors INTEGER,sessions INTEGER,clicks INTEGER,active_ms INTEGER,PRIMARY KEY(scope,bucket,period));
    INSERT INTO ${totals} ${aggregate(rows)}`);
 }else if(changedIds){
  db.exec(`INSERT INTO ${totals} SELECT scope,bucket,period,${columns.map(column=>'SUM('+column+')').join(',')} FROM (
    SELECT scope,bucket,period,${columns.map(column=>'-'+column+' '+column).join(',')} FROM ${name}_before UNION ALL ${aggregate(rows)})
    GROUP BY scope,bucket,period HAVING ${columns.map(column=>'SUM('+column+')<>0').join(' OR ')}
    ON CONFLICT(scope,bucket,period) DO UPDATE SET ${columns.map(column=>column+'='+column+'+excluded.'+column).join(',')};
    DELETE FROM ${totals} WHERE events=0`);
 }
 return totals;
}

export function rangeMetricRows(source:string,changedIds?:string){
 return [['total',"''"],['day','aligned'],['page','path']].map(([scope,bucket])=>
   ({sql:`SELECT id event_id,'${scope}' scope,${bucket} bucket,period,kind,visitor_key visitor,session_token session,active_ms,${changedIds?'id IN ('+changedIds+')':'1'} changed FROM (${source})`,group:scope==='total'?'period':'bucket,period',sessionCounts:scope!=='page'}));
}
