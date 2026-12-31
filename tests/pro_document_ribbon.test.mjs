import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sourceFunctionText} from './helpers/source_function.mjs';

const source=readFileSync(new URL('../js/pro_ribbon.js',import.meta.url),'utf8');
test('Pro explosion button mirrors disabled state and can recover when Assembly mode returns',()=>{
 const attrs={'aria-label':'Explode','aria-pressed':'false','aria-disabled':'true'};
 const sourceButton={getAttribute:key=>attrs[key]??null,title:'Explode'};
 const button={dataset:{proBind:'mcmd:explode'},attrs:{},querySelector:()=>({textContent:''}),getAttribute(key){return this.attrs[key]??null;},setAttribute(key,value){this.attrs[key]=value;}};
 const sync=new Function('document',sourceFunctionText(source,'syncExplodeBinding')+';return syncExplodeBinding;')({querySelector:()=>sourceButton});
 sync(button);assert.equal(button.disabled,true);assert.equal(button.attrs['aria-disabled'],'true');
 attrs['aria-disabled']='false';attrs['aria-pressed']='true';sync(button);assert.equal(button.disabled,false);assert.equal(button.attrs['aria-pressed'],'true');
});
