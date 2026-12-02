import {projectNavigationInputs} from '../src/navigation-inputs';
import {readFileSync} from 'node:fs';
import {describe,it,expect} from 'vitest';
import {parsePage} from '../../../page/src/validate';
import {filterExtensionErrors} from '../../../page/src/filters/filter-dependencies';
import {capabilityFloorErrors} from '../../../page/src/version';
import {filterCandidatesRequest,candidateContextKey} from '../../../data-execution/src/candidates/filter-candidates';
import {createFilterState,initialFilterValues,type FilterValues} from '../src/filter-state';
import {createDimensionValuesLoader} from '../src/dimension-values';
import {compilePresentation} from '../src/presentation';
import {createSharedFilterBridge} from '../../../embed/examples/shared-filter-bridge';
import {createKeyOfficeGateway} from '../../../../apps/playground/fixtures/key-office-filter/gateway';
import type {FilterDeclaration,DimensionFilterDeclaration} from '../../../page/src/filters/filter';
import type {FilterCandidatesRequest,FilterCandidatesResult} from '../src/ports';
// Generic boolean candidate dependency remains available outside the standard key-office identifiers.
const raw=JSON.parse(readFileSync('packages/page/fixtures/contract-valid/key-office-filter-demo.json','utf8').replaceAll('key-office','focus-only'));
raw.filters[0].candidateContext={filterIds:['focus-only'],reconcile:'intersection'};
raw.filters[1].enabledWhen={filter:'region',part:'values',op:'isNotEmpty'};
const parsed=parsePage(raw);if(!parsed.ok)throw new Error(JSON.stringify(parsed.errors));
const inputs=projectNavigationInputs(raw);
const page=parsed.page,filters=page.filters!,office=filters.find(f=>f.id==='region') as DimensionFilterDeclaration;
const key=(value:boolean)=>new Map<string,import("../src/filter-state").FilterValue>([['focus-only',{type:'boolean',value}]]);
const dimension=(values:string[])=>({type:'dimension' as const,dimension:'demo_office',level:'office',values});

describe('boolean candidate declaration and input',()=>{
 it('validates the complete demo and rejects new capabilities in old versions',()=>{
  expect(parsePage(raw).ok).toBe(true);
  const errors=capabilityFloorErrors({...raw,schemaVersion:'6.73'});
  expect(errors.some(e=>e.path==='/filters/1')).toBe(true);
  expect(errors.some(e=>e.path==='/filters/0')).toBe(true);
 });
 it('keeps invalid dependencies, cycles and illegal condition references rejected',()=>{
  expect(filterExtensionErrors([...filters,{id:'bad',type:'dimension',dimension:'bad',candidateContext:{filterIds:['missing'],reconcile:'intersection'}}]).length).toBeGreaterThan(0);
  const copy=structuredClone(raw);copy.filters[1].enabledWhen.filter='missing';expect(parsePage(copy).ok).toBe(false);
  const search:FilterDeclaration={id:'search',type:'search'};
  expect(filterExtensionErrors([search,{...office,candidateContext:{filterIds:['search'],reconcile:'intersection'}}]).length).toBeGreaterThan(0);
  expect(filterExtensionErrors([{...office,candidateContext:{filterIds:['rep-office'],reconcile:'intersection'}}]).length).toBeGreaterThan(0);
 });
 it.each([true,false])('serializes explicit %s and changes the context key',value=>{
  expect(filterCandidatesRequest(office,filters,key(value)).constraints.booleans).toEqual({'focus-only':value});
  expect(candidateContextKey(office,filters,key(value))).not.toBe(candidateContextKey(office,filters,new Map()));
 });
 it('does not send undeclared booleans and preserves default:false compatibility',()=>{
  const values=key(true);values.set('private',{type:'boolean',value:true});
  expect(filterCandidatesRequest(office,filters,values).constraints.booleans).toEqual({'focus-only':true});
  expect(initialFilterValues([{id:'focus-only',type:'boolean',default:false}]).size).toBe(0);
 });
 it('collects transitive boolean dependencies',()=>{
  const middle:DimensionFilterDeclaration={id:'middle',type:'dimension',dimension:'middle',candidateContext:{filterIds:['focus-only'],reconcile:'intersection'}};
  const target={...office,candidateContext:{filterIds:['middle'],reconcile:'intersection' as const}};
  expect(filterCandidatesRequest(target,[...filters,middle],key(false)).constraints.booleans).toEqual({'focus-only':false});
 });
});

describe('candidate reconciliation and legality gate',()=>{
 function state(selected?:string[]){
  const input=key(false);if(selected)input.set('region',dimension(selected));
  // Generic non-IOC multi-selection still uses the same coordinator.
  const declarations=filters.map(f=>f.id==='region'&&f.type==='dimension'?{...f,selection:{mode:'multiple' as const}}:f);
  const state=createFilterState(input,declarations,new Map(),{candidates:true});
  state.candidate('region','ready',['A1','A2']);return state;
 }
 it('continues after a nonempty receipt when no office was previously selected',()=>{
  const s=state();s.write('focus-only',{type:'boolean',value:true});expect(s.blocked().has('region')).toBe(true);
  s.candidate('region','ready',['A1']);expect(s.blocked().has('region')).toBe(false);
 });
 it('keeps the valid intersection',()=>{
  const s=state(['A1','A2']);s.write('focus-only',{type:'boolean',value:true});s.candidate('region','ready',['A1']);
  expect(s.toURL()).toContain('region=A1');expect(s.toURL()).not.toContain('A2');expect(s.blocked().has('region')).toBe(false);
 });
 it('requires explicit confirmation after losing a selection, including another upstream change',()=>{
  const s=state(['A2']);s.write('focus-only',{type:'boolean',value:true});s.candidate('region','ready',['A1']);
  expect(s.blocked().has('region')).toBe(true);
  s.write('focus-only',{type:'boolean',value:false});s.candidate('region','ready',['A1','A2']);expect(s.blocked().has('region')).toBe(true);
  s.write('region',null);expect(s.blocked().has('region')).toBe(false);
 });
 it.each(['empty','error','unavailable','denied','unconfigured'] as const)('does not broaden on %s',status=>{
  const s=state();s.write('focus-only',{type:'boolean',value:true});s.candidate('region',status);expect(s.blocked().has('region')).toBe(true);
 });
 it('enables through the unified presentation gate without changing existing values',()=>{
  const program=compilePresentation(page);expect(program.evaluate({filters:key(true)}).gate(filters[1]).enabled).toBe(false);
  const values=key(true);values.set('region',{type:'dimension',dimension:'demo_region',level:'region-dept',values:['A']});
  expect(program.evaluate({filters:values}).gate(filters[1]).enabled).toBe(true);expect(values.get('focus-only')).toEqual({type:'boolean',value:true});
 });
});

it('loader sends booleans, cancels stale responses and isolates false from true cache',async()=>{
 const pending:Array<{request:FilterCandidatesRequest;signal:AbortSignal;resolve:(result:FilterCandidatesResult)=>void}>=[];
 const loader=createDimensionValuesLoader({async fetchData(){return {rows:[]};},fetchFilterCandidates(request,{signal}){return new Promise(resolve=>pending.push({request,signal,resolve}));}});
 let latest:any;loader.subscribe(value=>latest=[...value.values()].at(-1));
 loader.loadFilter(filterCandidatesRequest(office,filters,key(true)),'true');
 loader.loadFilter(filterCandidatesRequest(office,filters,key(false)),'false');
 expect(pending.map(p=>p.request.constraints.booleans)).toEqual([{'focus-only':true},{'focus-only':false}]);expect(pending[0].signal.aborted).toBe(true);
 pending[1].resolve({kind:'values',candidates:[{value:'A2',label:'ordinary'}]});await Promise.resolve();
 pending[0].resolve({kind:'values',candidates:[{value:'A1',label:'key'}]});await Promise.resolve();expect(latest.candidates[0].value).toBe('A2');
 loader.loadFilter(filterCandidatesRequest(office,filters,key(true)),'true');expect(pending).toHaveLength(3);loader.dispose();expect(pending[2].signal.aborted).toBe(true);
});

describe('host shared filter example',()=>{
 const bindings={'focus-only':'focus-only',region:'region',mtime:'mtime'};
 it('carries true and false, preserves explicit URL and nonfilter parameters, and records clears',()=>{
  const bridge=createSharedFilterBridge();bridge.recordSearch(inputs,'focus-only=true&region=A&mtime=2026-09&rep-office=A1',bindings);
  const next=new URLSearchParams(bridge.initialSearch(inputs,'heading=keep&focus-only=false',bindings));
  expect(next.get('focus-only')).toBe('false');expect(next.get('region')).toBe('A1');expect(next.get('region.level')).toBe('office');expect(next.get('heading')).toBe('keep');expect(next.has('rep-office')).toBe(false);
  bridge.recordSearch(inputs,'focus-only=false',bindings);expect(bridge.initialSearch(inputs,'',bindings)).toBe('focus-only=false');
 });
 it('maps IDs and rejects incompatible dimensions and precision',()=>{
  const bridge=createSharedFilterBridge();bridge.recordSearch(inputs,'focus-only=true&region=A&mtime=2026-09',bindings);
  expect(bridge.initialSearch([{id:'other',type:'boolean'}],'',{'focus-only':'other'})).toBe('other=true');
  expect(bridge.initialSearch([{id:'region',type:'dimension',dimension:'different'},{id:'mtime',type:'timePoint',granularity:'date'}],'',bindings)).toBe('');
  bridge.recordSearch([],'',bindings);expect(bridge.snapshot()['focus-only'].parts.value).toEqual(['true']);
 });
});

it('default Region candidate requests preserve the complete organization tree while checked',async()=>{
 const document=JSON.parse(readFileSync('packages/page/fixtures/contract-valid/key-office-filter-demo.json','utf8'));
 const parsed=parsePage(document);if(!parsed.ok)throw Error(JSON.stringify(parsed.errors));
 const declarations=parsed.page.filters!,region=declarations[0] as DimensionFilterDeclaration;
 const gateway=createKeyOfficeGateway(),controller=new AbortController();
 for(const value of [true,false]){
  const request=filterCandidatesRequest(region,declarations,new Map([['key-office',{type:'boolean',value}]]));
  expect(request.constraints.booleans).toBeUndefined();
  const result=await gateway.fetchFilterCandidates!(request,{signal:controller.signal});
  expect(result.kind==='values'&&result.candidates.map(c=>c.value)).toEqual(['A','B','A1','A2','B1','B2']);
 }
});
