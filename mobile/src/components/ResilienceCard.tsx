import React,{useEffect,useState} from 'react';
import {ShieldCheck} from 'lucide-react-native';
import {Card,CardHeader,Label,Message,Badge,Metric,MetricGrid,Action,ActionRow,ListAction} from './TwinControls';
import {useTheme} from '../theme/ThemeContext';
import {api} from '../api/client';
import {EnergyResult,parseOutages} from '../api/simulation';
type Comparison={id:string;created_at:string;result:{method:string;baseline:EnergyResult;optimized:EnergyResult;critical_coverage_pct:number|null;baseline_critical_coverage_pct:number|null;critical_energy_saved_kwh:number;status:string;candidate_selected:boolean;actions:Array<{minute:number;reason:string;protected_future_kwh:number}>;assumptions:string[]}};
/** The two battery traces of the shown comparison, so a screen can draw them. */
export type ResilienceTraces={baseline:EnergyResult;optimized:EnergyResult};
export function ResilienceCard({buildingId,outages,useGenerator,onTraces}:{buildingId:string;outages:string;useGenerator:boolean;onTraces?:(traces:ResilienceTraces|null)=>void}){
 const {tokens:t}=useTheme();
 const [result,setResult]=useState<Comparison|null>(null);const [history,setHistory]=useState<Comparison[]>([]);const [busy,setBusy]=useState(false);const [step,setStep]=useState(0);const [message,setMessage]=useState('Compare against the same physical baseline using the settings above.');
 useEffect(()=>{let active=true;setResult(null);setHistory([]);if(buildingId)api.get<Comparison[]>(`/buildings/${buildingId}/resilience`).then(r=>{if(active)setHistory(r);}).catch(e=>{if(active)setMessage(e.message);});return()=>{active=false;};},[buildingId]);
 async function run(){setBusy(true);try{const r=await api.post<Comparison>(`/buildings/${buildingId}/resilience`,{outages:parseOutages(outages),use_generator:useGenerator});setResult(r);setStep(0);setHistory([r,...history].slice(0,10));setMessage('Comparison saved. Simulation only.');}catch(e:any){setMessage(e.message);}finally{setBusy(false);}}
 const value=result?.result;const point=value?.optimized.trace[step] as (EnergyResult['trace'][number]&{dispatch_reason:string;protected_future_kwh:number})|undefined;
 useEffect(()=>{onTraces?.(value?{baseline:value.baseline,optimized:value.optimized}:null);},[result]);
 return <Card><CardHeader title="Outage resilience comparison" icon={<ShieldCheck size={18} color={t.limeText}/>}/><Action title="Compare & Save Resilience" variant="secondary" disabled={!buildingId||busy} onPress={run}/><Message>{message}</Message>
 {value&&<><Badge label={value.status.replaceAll('_',' ').toUpperCase()} tone="info"/><Label tone="secondary" caption>{value.method}</Label><MetricGrid><Metric label="Critical coverage" value={`${value.baseline_critical_coverage_pct?.toFixed(1)??'N/A'}% → ${value.critical_coverage_pct?.toFixed(1)??'N/A'}%`}/><Metric label="Critical energy saved" value={value.critical_energy_saved_kwh.toFixed(3)} unit="kWh" tone="accent"/><Metric label="Critical unmet" value={`${value.baseline.summary.unserved_critical_kwh.toFixed(3)} → ${value.optimized.summary.unserved_critical_kwh.toFixed(3)}`} unit="kWh"/><Metric label="Total unmet" value={`${value.baseline.summary.unmet_kwh.toFixed(3)} → ${value.optimized.summary.unmet_kwh.toFixed(3)}`} unit="kWh"/><Metric label="Generator" value={value.optimized.summary.generator_kwh.toFixed(2)} unit="kWh"/><Metric label="Fuel" value={value.optimized.summary.generator_fuel_l.toFixed(2)} unit="L"/></MetricGrid><Label tone="secondary" caption>{value.candidate_selected?'Critical-reserve policy selected.':'Baseline retained: the reserve candidate did not improve the comparison.'}</Label>
 {point&&<><Label strong>Interval {step+1}/96 · minute {point.minute} · Battery {point.soc_pct.toFixed(1)}%</Label><Label tone="secondary" caption>{point.dispatch_reason}</Label><Label tone="secondary" caption>Future critical reserve estimate {point.protected_future_kwh.toFixed(3)} kWh · Unmet {point.unmet_kw.toFixed(3)} kW</Label><ActionRow><Action title="Previous" label="Previous Resilience Interval" variant="secondary" disabled={step===0} onPress={()=>setStep(step-1)}/><Action title="Next" label="Next Resilience Interval" variant="secondary" disabled={step===95} onPress={()=>setStep(step+1)}/></ActionRow></>}
 {value.assumptions.map(a=><Label key={a} tone="secondary" caption>{a}</Label>)}<Label tone="secondary" caption>Saved comparison {result!.id.slice(0,8)} · {new Date(result!.created_at).toLocaleString()}</Label></>}
 <Label tone="secondary" caption strong>Saved comparisons</Label>{history.map(r=><ListAction key={r.id} title={`${new Date(r.created_at).toLocaleString()} · ${r.id.slice(0,8)}`} onPress={()=>{setResult(r);setStep(0);}}/>)}
 </Card>;
}

// Saved comparison: normal battery use and critical reserve.
// Card to compare two battery rules for one building.
// Current result, history, loading, selected step and message.
// When the building changes, load its saved comparisons.
// Run a new comparison and add it to the history.
// point is the selected 15 minute step.
// Send both battery traces to the parent screen.
