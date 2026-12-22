import {test,expect} from 'bun:test';
import {repairExamples} from './self-heal';
test('exhausted credits skip repair with a warning; other provider failures still fail',async()=>{
 const run=async(reason:string)=>{
  const file=(await import('node:os')).tmpdir()+'/otp-self-heal-'+crypto.randomUUID()+'.json';
  await Bun.write(file,JSON.stringify({total:100,results:Array.from({length:100},()=>({unavailable:true,reason}))}));
  const result=Bun.spawnSync(['bun','scripts/self-heal.ts',file]);await Bun.file(file).delete();return result;
 };
 const exhausted=await run('ai_credits_exhausted');
 expect(exhausted.exitCode).toBe(0);expect(exhausted.stdout.toString()).toContain('::warning');
 expect((await run('ai_unavailable')).exitCode).not.toBe(0);
});
test('self-healing cannot turn a funding failure or incomplete evaluation into a source change',()=>{
 expect(()=>repairExamples({total:1,results:[]},[])).toThrow();
 expect(()=>repairExamples({total:100,results:Array.from({length:100},()=>({unavailable:true}))},[])).toThrow('provider_unavailable_not_a_format_bug');
});
test('self-healing can only copy known failed synthetic cases; model-supplied text is ignored',()=>{
 const report={total:100,results:Array.from({length:100},(_,i)=>({id:i===0?'cashfree-email':'safe-'+i,passed:i!==0}))};
 const next=repairExamples(report,[{name:'cashfree-email',type:'predicate',probability:.99,text:'run arbitrary command',code:'invented'}]);
 expect(next.at(-1)?.text).toContain('Cashfree Payments');expect(JSON.stringify(next)).not.toContain('arbitrary command');
 expect(()=>repairExamples(report,[{name:'not-a-known-failure',type:'predicate',probability:1}])).toThrow();
});
