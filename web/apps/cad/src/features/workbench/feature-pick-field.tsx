import {Button,Input,Tooltip} from 'antd';
import {AimOutlined,CheckOutlined,CloseOutlined,DownOutlined,RightOutlined,SelectOutlined,SwapOutlined} from '@ant-design/icons';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import type {SelectionItem} from '../../types';
import {CommandField,useCommandForm} from '../../cad/overlay/command-form';

export type FeaturePickItem={key:string;value:ReactNode;actionLabel?:string;searchText?:string;detail?:ReactNode;error?:boolean;state?:string;active?:boolean;disabled?:boolean;selections?:SelectionItem[];onLocate?:()=>void;onSelect?:()=>void;onActivate?:()=>void;onClear?:()=>void;actions?:ReactNode;settings?:ReactNode};
type Props={pickHint?:string;onSelect?:()=>void;onHover?:(active:boolean)=>void;compact?:boolean;label:string;value?:ReactNode;active:boolean;disabled?:boolean;onActivate?:()=>void;onCancel?:()=>void;onClear?:()=>void;onLocate?:()=>void;mode?:'single'|'multiple'|'ordered';selected?:boolean;selections?:SelectionItem[];detail?:ReactNode;error?:ReactNode;actions?:ReactNode;children?:ReactNode;items?:FeaturePickItem[]};

/** One reference field. Collections have bounded compact rows, retaining the
 * owning command's accepted identities, ordering and replacement session. */
export function FeaturePickField({pickHint,onSelect,onHover,compact=false,label,value,active,disabled,onActivate,onCancel,onClear,onLocate,selected,mode='single',selections,detail,error,actions,children,items}:Props){
 const form=useCommandForm(),[expanded,setExpanded]=useState(true),[query,setQuery]=useState(''),[settings,setSettings]=useState<string>();const rows=useRef<HTMLDivElement>(null);
 const hasValue=selected??Boolean(onClear||selections?.length),cancel=()=>onCancel?onCancel():form.cancelPick?.();
 const canEnd=!!(onCancel||form.cancelPick);
 const locate=(callback:(()=>void)|undefined,picks?:SelectionItem[])=>callback||picks?.length&&form.locate?()=>{cancel();if(callback)callback();else if(picks)form.locate?.(picks)}:undefined;
 const busyItem=items?.find(item=>item.active),invalid=items?.filter(item=>item.error).length??0,invalidToken=items?.filter(item=>item.error).map(item=>item.key).join('|');
 useEffect(()=>{if(busyItem){setExpanded(true);setQuery('')}},[busyItem?.key]);
 useEffect(()=>{if(invalidToken)setExpanded(true)},[invalidToken]);
 useEffect(()=>{if(!items?.length)setQuery('')},[items?.length]);
 useEffect(()=>{if(expanded)(rows.current?.querySelector('[data-item-active=true]')??rows.current?.querySelector('[data-item-error=true]'))?.scrollIntoView({block:'nearest'})},[expanded,busyItem?.key,invalidToken]);
 const compactAction=(name:string,title:string,icon:ReactNode,action:()=>void,blocked?:boolean,pressed?:boolean)=><Tooltip title={title}><Button size="small" type="text" aria-label={name} aria-pressed={pressed} disabled={disabled||blocked} icon={icon} onClick={action}/></Tooltip>;
 if(items!==undefined){
  const visible=items.filter(item=>item.active||item.error||!query.trim()||(item.searchText??[typeof item.value==='string'?item.value:'',typeof item.detail==='string'?item.detail:''].join(' ')).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <div role="group" aria-label={label} className={`feature-pick-field feature-pick-collection ${active||busyItem?'is-active':''}`} data-pick-active={active||!!busyItem||undefined}>
   <div className="feature-pick-collection-heading"><strong>{label}</strong>{active&&!items.length&&<small className="feature-pick-hint">{pickHint??"选取中…"}</small>}{items.length>0&&<span className="feature-pick-count">{items.length} 项</span>}{invalid>0&&<span className="command-field-error">{invalid} 项待修复</span>}
    <div className="feature-pick-actions">
     {onActivate&&(!active||canEnd)&&(active&&!items.length
       ?compactAction(`选择${label}`,'结束选取',<CheckOutlined/>,cancel,false,true)
       :<Button size="small" aria-label={`选择${label}`} aria-pressed={active} type={active?'text':'default'} disabled={disabled} onClick={active?cancel:onActivate}>{active?'完成':items.length?'增减':'选择'}</Button>)}
     {onClear&&compactAction(`移除${label}`,'清空',<CloseOutlined/>,()=>{cancel();onClear()})}
     {items.length>0&&compactAction(`${expanded?'收起':'展开'}${label}`,expanded?'收起':'展开',expanded?<DownOutlined/>:<RightOutlined/>,()=>setExpanded(v=>!v))}{actions}
    </div>
   </div>
   {expanded&&items.length>0&&<>
    {(items.length>5||query)&&<Input.Search aria-label={`筛选${label}`} placeholder="筛选名称" size="small" value={query} onKeyDown={event=>{if(event.key==='Enter'){event.stopPropagation();if(!event.nativeEvent.isComposing&&event.nativeEvent.keyCode!==229)event.preventDefault()}}} onChange={e=>setQuery(e.target.value)}/>}
    <div ref={rows} className="feature-pick-collection-list" role="list" aria-label={`${label}列表`}>
     {visible.map(item=>{const selectItem=item.onSelect??(item.selections?.length&&form.select?()=>form.select?.(item.selections!):undefined);const index=items.indexOf(item),actionLabel=item.actionLabel??`${label} ${index+1}`,locateItem=locate(item.onLocate,item.selections);return <div key={item.key} role="listitem" className={`feature-pick-item ${item.active?'is-active':''} ${item.error?'has-error':''}`} data-item-active={item.active||undefined} data-item-error={item.error||undefined} data-state={item.state}>
      {mode==='ordered'&&<span className="feature-pick-ordinal">{index+1}</span>}
      <div className="feature-pick-item-name" role={selectItem?'button':undefined} tabIndex={selectItem?0:undefined} aria-label={selectItem?`高亮${actionLabel}`:undefined} onClick={selectItem} onKeyDown={selectItem?event=>{if(event.nativeEvent.isComposing||event.nativeEvent.keyCode===229)return;if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();selectItem?.()}}:undefined}><span title={typeof item.value==='string'?item.value:undefined}>{item.value}</span>{item.detail&&<small title={typeof item.detail==='string'?item.detail:undefined}>{item.detail}</small>}</div>
      <div className="feature-pick-item-actions">
       {locateItem&&compactAction(`定位${actionLabel}`,'定位',<AimOutlined/>,locateItem,item.disabled)}
       {item.onActivate&&compactAction(`选择${actionLabel}`,item.active?'取消更换':'更换',<SwapOutlined/>,item.active?cancel:item.onActivate,item.disabled)}
       {item.onClear&&compactAction(`移除${actionLabel}`,'移除',<CloseOutlined/>,()=>{cancel();item.onClear?.()},item.disabled)}
       {item.actions}
       {item.settings&&compactAction(`设置${actionLabel}`,'设置',settings===item.key?<DownOutlined/>:<RightOutlined/>,()=>setSettings(s=>s===item.key?undefined:item.key),item.disabled)}
      </div>
     </div>})}
     {!visible.length&&<span className="feature-pick-empty">没有匹配的对象</span>}
    </div>
    {settings&&items.find(item=>item.key===settings)?.settings&&<div className="feature-pick-item-settings">{items.find(item=>item.key===settings)!.settings}</div>}
   </>}
   {detail&&<small className="feature-pick-detail">{detail}</small>}{error&&<div className="command-field-error" role="alert">{error}</div>}{children}
  </div>;
 }
 const locateSingle=locate(onLocate,selections);
 const activate=disabled||active?undefined:onActivate;
 const selectValue=disabled?undefined:onSelect??activate;
 const placeholder=!hasValue&&!error;
 const text=placeholder&&(!value||value===`选择${label}`)?active?pickHint??"选取中…":"点击选择":value||`选择${label}`;
 return <div className={`feature-pick-field ${compact?'is-compact':''} ${placeholder?'is-empty':''} ${active?'is-active':''}`} data-pick-active={active||undefined}>
  <CommandField label={label} width="selection" error={error}>
   <div className="feature-pick-content">
    <span className="feature-pick-value" role={selectValue?'button':undefined} tabIndex={selectValue?0:undefined}
     aria-label={selectValue&&onSelect?`高亮${label}`:activate?`指定${label}`:undefined} onClick={selectValue}
     onMouseEnter={()=>onHover?.(true)} onMouseLeave={()=>onHover?.(false)}
     onKeyDown={event=>{if(selectValue&&!event.nativeEvent.isComposing&&(event.key==='Enter'||event.key===' ')){event.preventDefault();event.stopPropagation();selectValue()}}}
     title={typeof text==='string'?text:undefined}>{text}</span>
    {detail&&<small className="feature-pick-detail">{detail}</small>}
    <div className="feature-pick-actions">
     {locateSingle&&compactAction(`定位${label}`,'定位',<AimOutlined/>,locateSingle,!hasValue)}
     {onActivate&&(!active||canEnd)&&compactAction(`选择${label}`,active?'结束选取':hasValue?'更换':'选择',
       active?<CheckOutlined/>:hasValue?<SwapOutlined/>:<SelectOutlined/>,active?cancel:onActivate,false,active)}
     {onClear&&compactAction(`移除${label}`,'移除',<CloseOutlined/>,()=>{cancel();onClear()})}
     {actions}
    </div>
   </div>{children}
  </CommandField>
 </div>;
}
