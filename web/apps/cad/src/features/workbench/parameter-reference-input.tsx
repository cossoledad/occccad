import {AutoComplete,Dropdown,Input,type InputRef} from "antd";
import {createContext,useContext,useState,type FocusEventHandler,type Ref} from "react";
import type {Feature,ParameterDefinition} from "../../types";
import {insertParameterReference,isLengthParameter,parameterCompletions,parameterDisplayValue} from "./parameter-editor";

export const DimensionSources=createContext<readonly Feature[]|undefined>(undefined);

/** A single expression field. Parameter completion replaces only the word at
 * the caret; choosing a reference never opens a second input or writes a value. */
export function ParameterReferenceInput({id,value="",onChange,parameters,excludeId,disabled,placeholder,unit,onBlur,autoFocus,inputRef,onFocus,label,onConfirm,compact}:{
 id?:string;value?:string;onChange?:(value:string)=>void;parameters:ParameterDefinition[];excludeId?:string;disabled?:boolean;placeholder?:string;unit?:"mm"|"cm"|"m"|"in";onBlur?:()=>void;
 autoFocus?:boolean;inputRef?:Ref<InputRef>;onFocus?:FocusEventHandler<HTMLInputElement>;label?:string;onConfirm?:()=>void;compact?:boolean;
}) {
 const [caret,setCaret]=useState<{source:string;at:number;end:number}>();
 const owners=useContext(DimensionSources);
 const [open,setOpen]=useState(false);
 const references=open&&owners?parameters.flatMap(p=>{
   if(!p.ownerFeatureId||p.parameterId===excludeId||!p.evaluatedValue||!/^[A-Za-z_][A-Za-z0-9_]*$/.test(p.key))return [];
   if(unit?!isLengthParameter(p):p.dimension.Semantic!=="ANGLE")return [];
   const owner=owners.find(f=>f.id===p.ownerFeatureId&&!f.suppressed&&!f.evaluationStatus);
   return owner?[{key:p.key,label:`${owner.name??owner.type} · ${p.displayAlias??p.label??p.key} · ${parameterDisplayValue(p,unit)}`}]:[];
 }):[];
 const reference=owners&&<Dropdown open={open} onOpenChange={setOpen} trigger={["click"]} disabled={disabled}
   menu={{items:references.length?references:[{key:"empty",label:"上游没有同量纲的尺寸",disabled:true}],onClick:({key})=>{
      setOpen(false);onChange?.(insertParameterReference(value,key,caret?.source===value?{start:caret.at,end:caret.end}:undefined));
   }}}>
    <button type="button" title="引用上游尺寸" aria-label="引用上游尺寸" disabled={disabled} onMouseDown={event=>event.preventDefault()}
      style={{border:0,padding:0,background:"none",color:"inherit",fontStyle:"italic",cursor:"pointer"}}>ƒ</button>
   </Dropdown>;
 const options=parameterCompletions(value,parameters,excludeId,caret?.source===value?caret.at:value.length).map(({parameter:p,value})=>({value,label:`${p.displayAlias??p.key} · ${parameterDisplayValue(p,unit)}`}));
 return <AutoComplete value={value} options={options} disabled={disabled} onChange={onChange} onBlur={onBlur} popupMatchSelectWidth={false} variant={compact?'borderless':undefined} style={{minWidth:0,width:'100%'}}>
  <Input suffix={reference} ref={inputRef} disabled={disabled} autoFocus={autoFocus} variant={compact?'borderless':undefined} size={compact?'small':undefined} onFocus={onFocus} onSelect={event=>setCaret({source:event.currentTarget.value,at:event.currentTarget.selectionStart??value.length,end:event.currentTarget.selectionEnd??value.length})} aria-label={label} id={id} placeholder={placeholder??"数值或公式"} data-quantity-input="true" onPressEnter={event=>{if(!event.nativeEvent.isComposing&&!options.length){event.preventDefault();event.stopPropagation();event.currentTarget.blur();onConfirm?.();}}}/>
 </AutoComplete>;
}
