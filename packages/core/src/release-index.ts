import type { Entry, PublishedEntry, Release } from '@weava/contracts';
import {documentGroups} from './document-index.ts';
import {BoundedCache} from './cache.ts';

const indexes = new WeakMap<Release, ReturnType<typeof createIndex>>();
export const entryLabels = (entry: Entry) => [...(entry.termIds?.tags ?? entry.tags).map(id => 'tag:' + id), ...(entry.termIds?.categories ?? entry.categories).map(id => 'category:' + id)];
export const newestFirst = (a: PublishedEntry, b: PublishedEntry) => String(b.publishedAt).localeCompare(String(a.publishedAt)) || a.id.localeCompare(b.id);
function createIndex(release: Release) {
  const byId = new Map(release.entries.map(entry => [entry.id, entry]));
  const byPath = new Map(release.entries.map(entry => [entry.path, entry]));
  const publicEntries = release.entries.filter(entry => entry.visibility !== 'private');
  const posts = publicEntries.filter(entry => entry.kind === 'content');
  // Routing and paginated queries need identity maps, not recommendations or
  // rankings. Prepare each sorted projection only when its caller asks for it.
  let sortedPosts:PublishedEntry[]|undefined,ranked:PublishedEntry[]|undefined,labels:Map<string,PublishedEntry[]>|undefined;
  let positions:Map<PublishedEntry,number>|undefined;
  const labelCounts=new WeakMap<Entry,Map<string,number>>();
  const labelsFor=(entry:Entry)=>{
    let counts=labelCounts.get(entry);
    if(!counts){counts=new Map();for(const label of entryLabels(entry))counts.set(label,(counts.get(label)??0)+1);labelCounts.set(entry,counts);}
    return counts;
  };
  let documents:ReturnType<typeof documentGroups>|undefined;
  return {byId,byPath,publicEntries,labelsFor,
    recommendations:new BoundedCache<string,{limit:number;items:PublishedEntry[]}>(128,2*1024*1024),
    get documentation(){return documents??=documentGroups(release.entries);},
    get posts(){return sortedPosts??=posts.sort(newestFirst);},
    get recommendable(){return ranked??=this.posts.filter(entry=>entry.indexable);},
    get recommendationPositions(){return positions??=new Map(this.recommendable.map((entry,index)=>[entry,index]));},
    get byLabel(){
      if(!labels){labels=new Map();for(const entry of this.recommendable)for(const label of labelsFor(entry).keys()){const items=labels.get(label)??[];items.push(entry);labels.set(label,items);}}
      return labels;
    },
  };
}
/** Release objects are immutable once composed. Weak keys cannot retain archived versions. */
export function releaseIndex(release: Release) {
  let index = indexes.get(release);
  if (!index) { index = createIndex(release); indexes.set(release, index); }
  return index;
}
export function invalidateReleaseIndex(release: Release) { indexes.delete(release); }
