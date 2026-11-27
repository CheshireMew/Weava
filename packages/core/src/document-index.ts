import {WeavaError,type PublishedEntry} from '@weava/contracts';

function buildTree(items:PublishedEntry[]){
  const byId=new Map(items.map(item=>[item.id,item])),children=new Map<string|undefined,PublishedEntry[]>();
  for(const item of items){
    const parent=byId.has(item.documentation?.parentId??'')?item.documentation!.parentId:undefined;
    const siblings=children.get(parent)??[];siblings.push(item);children.set(parent,siblings);
  }
  for(const siblings of children.values())siblings.sort((a,b)=>(a.documentation?.order??0)-(b.documentation?.order??0)||a.title.localeCompare(b.title));
  const ordered:PublishedEntry[]=[],depths=new Map<string,number>(),positions=new Map<string,number>();
  const pending=(children.get(undefined)??[]).map(item=>({item,depth:0})).reverse();
  while(pending.length){
    const {item,depth}=pending.pop()!;
    positions.set(item.id,ordered.length);ordered.push(item);depths.set(item.id,depth);
    const descendants=children.get(item.id)??[];
    for(let index=descendants.length-1;index>=0;index--)pending.push({item:descendants[index],depth:depth+1});
  }
  if(ordered.length!==items.length)throw new WeavaError('文档导航存在循环。');
  return {items:ordered,byId,depths,positions};
}

/** Build each immutable release/group once, with separate public/private views. */
export function documentGroups(entries:PublishedEntry[]){
  const groups=new Map<string,PublishedEntry[]>(),trees=new Map<PublishedEntry[],ReturnType<typeof buildTree>>(),publicGroups=new Map<string,PublishedEntry[]>();
  for(const entry of entries)if(entry.documentation){const items=groups.get(entry.documentation.group)??[];items.push(entry);groups.set(entry.documentation.group,items);}
  return {get(group:string,includePrivate:boolean){
    let items=groups.get(group)??[];
    if(!includePrivate){
      let visible=publicGroups.get(group);
      if(!visible){visible=items.some(item=>item.visibility==='private')?items.filter(item=>item.visibility!=='private'):items;publicGroups.set(group,visible);}
      items=visible;
    }
    let tree=trees.get(items);if(!tree){tree=buildTree(items);trees.set(items,tree);}return tree;
  }};
}
