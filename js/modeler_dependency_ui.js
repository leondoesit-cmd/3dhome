import { treeIssueText as tx } from "./tree_issue_strings.js";
import { getLang } from "./i18n.js";
import { hebrewText } from "./modeler/hebrew_texts.js";
const hosts=new WeakMap();
export function dependencyTreeIndex(model){
  const index=new Map();
  function walk(nodes,parent){for(const node of nodes||[]){index.set(node.id,{node,parent});walk(node.children,node.id);}}
  walk(model?.nodes,null);return index;
}
export function dependencyTreeAnchor(index,target,visible){
  const candidates=[...index.values()].filter(({node})=>(node.dependencyId||node.targetId)===target);
  for(const candidate of candidates){let item=candidate;
    while(item){if(visible.has(item.node.id))return {id:item.node.id,collapsed:item!==candidate};item=index.get(item.parent);}}
  return null;
}
function element(tag,cls,text){const node=document.createElement(tag);node.className=cls||'';if(text!==undefined)node.textContent=text;return node;}
function rowVisible(row){
  if(!row || row.isConnected===false)return false;
  const r=row.getBoundingClientRect();if(!r.width||!r.height||r.right<=0||r.left>=window.innerWidth||r.bottom<=0||r.top>=window.innerHeight)return false;
  for(let parent=row.parentElement;parent;parent=parent.parentElement){
    const style=window.getComputedStyle(parent);
    if(parent.hidden||style.display==='none'||style.visibility==='hidden')return false;
    const overflow=style.overflowY;
    if(['auto','scroll','hidden','clip'].includes(overflow)){const b=parent.getBoundingClientRect();if(r.bottom<=b.top||r.top>=b.bottom)return false;}
  }
  return true;
}
function redrawArrows(root,record){
  root.querySelectorAll('.md-dependency-arrows').forEach(n=>n.remove());
  root.querySelectorAll('.md-dependency-anchor').forEach(n=>n.classList.remove('md-dependency-anchor'));
  const panel=root.querySelector('.md-dependency-panel'),calls=root.querySelector('.md-dependency-callouts');
  const visibleIds=new Set([...root.querySelectorAll("[data-node-id]")].filter(rowVisible).map(row=>row.dataset.nodeId));
  const focusAnchor=record.state&&dependencyTreeAnchor(dependencyTreeIndex(record.model),record.state.focus,visibleIds);
  const visible=!!record.state&&!record.dismissed&&rowVisible(panel)&&!!focusAnchor;
  if(calls)calls.hidden=!visible;
  if(!visible)return;
  if(panel&&calls){const box=panel.getBoundingClientRect(),width=Math.min(320,Math.max(120,window.innerWidth-16));calls.style.width=width+'px';calls.style.left=Math.max(8,Math.min(box.right+8,window.innerWidth-width-8))+'px';const dock=root.querySelector('.ps-dock')?.getBoundingClientRect();
    // a phone's or tablet's task bar stays free
    const floor=dock?.height?Math.min(dock.top,window.innerHeight):window.innerHeight;calls.style.top=Math.max(8,Math.min(box.top,floor-196))+'px';}
  const index=dependencyTreeIndex(record.model);
  for(const mount of root.querySelectorAll('.md-tree-mount')){
    const bounds=mount.getBoundingClientRect(),visible=new Map();
    for(const row of mount.querySelectorAll('[data-node-id]')){
      const r=row.getBoundingClientRect();if(rowVisible(row))visible.set(row.dataset.nodeId,r);
    }
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.classList.add('md-dependency-arrows');
    svg.setAttribute('width',String(mount.scrollWidth||bounds.width));svg.setAttribute('height',String(mount.scrollHeight||bounds.height));svg.setAttribute('aria-hidden','true');
    for(const edge of record.state.relations){
      const a=dependencyTreeAnchor(index,edge.from,visible),b=dependencyTreeAnchor(index,edge.to,visible);if(!a||!b)continue;
      for(const anchor of [a,b])if(anchor.collapsed){const row=[...mount.querySelectorAll('[data-node-id]')].find(n=>n.dataset.nodeId===anchor.id);row?.classList.add('md-dependency-anchor');}
      if(a.id===b.id)continue;
      const from=visible.get(a.id),to=visible.get(b.id),x=Math.max(4,Math.min(from.right,to.right)-bounds.left-8),y1=(from.top+from.bottom)/2-bounds.top,y2=(to.top+to.bottom)/2-bounds.top;
      const path=document.createElementNS(ns,'path');path.setAttribute('d',`M${x-8},${y1} H${x} V${y2} H${x-8} M${x-5},${y2-3} L${x-8},${y2} L${x-5},${y2+3}`);path.setAttribute('class',record.state.upstream.has(edge.from)?'parent':'child');svg.appendChild(path);
    }
    mount.appendChild(svg);
  }
}
export function renderDependencyPresentation(root,model,state,options,onOptions,nameOf){
  const host=root.querySelector('#mdParts');if(!host)return;
  let record=hosts.get(root);
  if(!record){record={};hosts.set(root,record);
    root.addEventListener('scroll',()=>redrawArrows(root,record),true);
    root.addEventListener('pointerdown',event=>{
      record.dismissed=!event.target.closest?.('#mdParts');redrawArrows(root,record);
    },true);
    root.addEventListener('transitionend',()=>redrawArrows(root,record),true);
    if(typeof MutationObserver!=='undefined'){
      record.visibilityObserver=new MutationObserver(()=>{
        const panel=root.querySelector('.md-dependency-panel');
        if(!rowVisible(panel)){record.dismissed=true;const calls=root.querySelector('.md-dependency-callouts');if(calls&&!calls.hidden)calls.hidden=true;}
      });
      record.visibilityObserver.observe(root,{subtree:true,attributes:true,attributeFilter:['class','hidden']});
    }
    if(typeof ResizeObserver!=='undefined'){record.observer=new ResizeObserver(()=>redrawArrows(root,record));record.observer.observe(root);}
  }
  if(record.state?.focus!==state?.focus)record.dismissed=false;
  Object.assign(record,{model,state});
  let panel=host.querySelector('.md-dependency-panel');
  if(!panel){panel=element('div','md-dependency-panel');panel.setAttribute('aria-label',tx('depPanel'));
    const controls=element('div','md-dependency-controls');
    for(const [key,name] of [['parents',tx('depParents')],['children',tx('depChildren')]]){
      const label=element('label'),input=element('input');input.type='checkbox';input.dataset.dependencyOption=key;input.setAttribute('aria-label',name);
      input.addEventListener('change',()=>onOptions(key,input.checked));label.append(input,element('span','',name));controls.appendChild(label);
    }
    panel.appendChild(controls);host.insertBefore(panel,host.firstChild);
  }
  for(const input of panel.querySelectorAll('input'))input.checked=options[input.dataset.dependencyOption]!==false;
  let calls=root.querySelector('.md-dependency-callouts');if(!calls){calls=element('div','md-dependency-callouts');calls.setAttribute('role','status');root.appendChild(calls);}calls.replaceChildren();
  if(state){
    const index=dependencyTreeIndex(model);
    // the names the tree itself shows, in the app's language
    const treeName=node=>nameOf?nameOf(node):hebrewText(node.name);
    const shown=item=>{const found=[...index.values()].find(({node})=>(node.dependencyId||node.targetId)===item.id);return found&&found.node.name===item.name?treeName(found.node):hebrewText(item.name);};
    const he=getLang()==='he';calls.dir=he?'rtl':'ltr';
    const focus=state.graph.nodes.get(state.focus);calls.appendChild(element('strong','',shown(focus)));
    const visible=new Set([...root.querySelectorAll('[data-node-id]')].filter(rowVisible).map(n=>n.dataset.nodeId));
    for(const edge of state.relations){
      const from=state.graph.nodes.get(edge.from),to=state.graph.nodes.get(edge.to),line=element('div','md-dependency-reference');
      line.appendChild(element('span','',shown(from)+(he?' ← ':' → ')+shown(to)));
      const a=dependencyTreeAnchor(index,edge.from,visible),b=dependencyTreeAnchor(index,edge.to,visible);
      const endpoints=[[tx('depParent'),from,a],[tx('depChild'),to,b]].filter(([, ,anchor])=>!anchor||anchor.collapsed).map(([role,node,anchor])=>role+' '+shown(node)+': '+(anchor?tx('depInside')+' '+treeName(index.get(anchor.id).node):tx('depOutside')));
      line.appendChild(element('small','',hebrewText(edge.label)+(endpoints.length?' · '+endpoints.join(' · '):'')));calls.appendChild(line);
    }
    if(!state.relations.length)calls.appendChild(element('small','',tx('depNone')));
  }
  redrawArrows(root,record);
}
