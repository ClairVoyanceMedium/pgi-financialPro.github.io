
const VERSION="memory-v1.2";
const SYMBOLS=Object.freeze("EURUSD=X GBPUSD=X USDJPY=X EURJPY=X GBPJPY=X USDCHF=X AUDUSD=X USDCAD=X EURGBP=X NZDUSD=X GC=F SI=F PA=F PL=F CL=F BZ=F NG=F HG=F CC=F CT=F ZW=F ZC=F ^FCHI ^GDAXI ^NDX ^GSPC ^DJI ^VIX ^FTSE DX-Y.NYB BTC-USD ETH-USD SOL-USD XRP-USD XLM-USD BNB-USD ADA-USD DOT-USD NVDA AAPL MSFT TSLA AMZN META MC.PA TTE.PA AIR.PA SAN.PA AMD".split(" "));
const nowSec=()=>Math.floor(Date.now()/1000);
const valid=x=>typeof x==="number"&&Number.isFinite(x)&&x>0;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const sigmoid=x=>1/(1+Math.exp(-clamp(x,-30,30)));
const price=r=>valid(r.adj_close)?r.adj_close:r.close;
function features(rows,i){
 if(i<20)return null;
 const p=price(rows[i]),p5=price(rows[i-5]),p20=price(rows[i-20]);
 if(![p,p5,p20].every(valid))return null;
 let ss=0;
 for(let j=i-9;j<=i;j++){const a=price(rows[j]),b=price(rows[j-1]);if(!valid(a)||!valid(b))return null;const r=Math.log(a/b);if(Math.abs(r)>.35)return null;ss+=r*r;}
 return [Math.log(p/p5),Math.log(p/p20),Math.sqrt(ss/10)];
}
function loss(list,fn){let ll=0,bs=0;const bins=Array.from({length:5},()=>[0,0,0]);for(const r of list){const p=clamp(fn(r.x),.001,.999);ll-=r.y*Math.log(p)+(1-r.y)*Math.log(1-p);bs+=(p-r.y)**2;const b=bins[Math.min(4,Math.floor(p*5))];b[0]++;b[1]+=p;b[2]+=r.y;}return {logloss:ll/list.length,brier:bs/list.length,ece:bins.reduce((s,b)=>s+Math.abs(b[1]-b[2]),0)/list.length};}
function fit(rows,horizon=1){
 const data=[];
 for(let i=20;i<rows.length-horizon;i++){const x=features(rows,i),p=price(rows[i]),n=price(rows[i+horizon]);if(!x||!valid(n)||!valid(p)||Math.abs(Math.log(n/p))>.35)continue;data.push({x,y:n>p?1:0});}
 if(data.length<500)return null;
 const a=Math.floor(data.length*.6),b=Math.floor(data.length*.8);
 const purge=horizon-1;const tr=data.slice(0,a-purge),va=data.slice(a,b-purge),te=data.slice(b);
 if(te.length<100)return null;
 const mean=[0,0,0],sd=[0,0,0];for(const r of tr)for(let j=0;j<3;j++)mean[j]+=r.x[j]/tr.length;
 for(const r of tr)for(let j=0;j<3;j++)sd[j]+=(r.x[j]-mean[j])**2/tr.length;
 for(let j=0;j<3;j++)sd[j]=Math.max(Math.sqrt(sd[j]),1e-6);
 const z=x=>x.map((v,j)=>clamp((v-mean[j])/sd[j],-5,5));
 const samples=tr.map(r=>({x:z(r.x),y:r.y}));
 const prior=clamp((tr.reduce((s,r)=>s+r.y,0)+1)/(tr.length+2),.01,.99);
 const w=[Math.log(prior/(1-prior)),0,0,0];
 for(let k=0;k<60;k++){let g0=0,g1=0,g2=0,g3=0;for(const r of samples){const e=sigmoid(w[0]+w[1]*r.x[0]+w[2]*r.x[1]+w[3]*r.x[2])-r.y;g0+=e;g1+=e*r.x[0];g2+=e*r.x[1];g3+=e*r.x[2];}w[0]-=.12*g0/tr.length;for(let j=1;j<=3;j++)w[j]-=.12*([0,g1,g2,g3][j]/tr.length+.04*w[j]);}
 const raw=x=>{const t=z(x);return sigmoid(w[0]+w[1]*t[0]+w[2]*t[1]+w[3]*t[2]);};
 let weight=0,best=loss(va,()=>prior).logloss;for(const v of [.25,.5,.75,1]){const l=loss(va,x=>v*raw(x)+(1-v)*prior).logloss;if(l<best){best=l;weight=v;}}
 const predict=x=>weight*raw(x)+(1-weight)*prior;
 const baseline=loss(te,()=>prior),holdout=loss(te,predict);
 const validated=weight>0&&holdout.logloss<baseline.logloss-.002&&holdout.brier<=baseline.brier&&holdout.ece<=.10;
 const latest=features(rows,rows.length-1);
 return {version:VERSION,train:tr.length,validation:va.length,holdoutCount:te.length,prior,weight,holdout,baseline,validated,asof:rows.at(-1).session_ts,pUp:validated&&latest?predict(latest):null,shadowP:latest?predict(latest):null,mean,sd,w,horizonSessions:horizon};
}

const RESEARCH_VERSION="daily-fixed-rules-v1";
const RESEARCH_RULES=["trend-20-60","breakout-20","range-reversion-20","ensemble-consensus"];
const RESEARCH_COST=.001;
function researchFeatures(rows,i){
 if(i<60)return null;const p=price(rows[i]),w=rows.slice(i-60,i+1).map(price);
 if(!w.every(valid))return null;
 const returns=w.slice(1).map((v,j)=>Math.log(v/w[j]));if(returns.some(r=>!Number.isFinite(r)||Math.abs(r)>.25))return null;
 const avg=a=>a.reduce((s,v)=>s+v,0)/a.length;
 const r20=Math.log(p/w[40]),r60=Math.log(p/w[0]),recent=w.slice(-20),mean=avg(recent);
 const sd=Math.sqrt(avg(recent.map(x=>(x-mean)**2))),vol=Math.sqrt(avg(returns.slice(-20).map(x=>x*x)));
 if(!valid(vol)||!valid(sd))return null;
 const exposure=Math.min(1,.01/vol);
 const trend=r20>0&&r60>0?1:r20<0&&r60<0?-1:0;
 const prior=w.slice(-21,-1),breakout=p>Math.max(...prior)?1:p<Math.min(...prior)?-1:0;
 const z=(p-mean)/sd,range=Math.abs(r60)<1.5*vol*Math.sqrt(60);
 const reversal=range?(z>2?-1:z< -2?1:0):0;
 const votes=[trend,breakout,reversal],sum=votes.reduce((a,b)=>a+b,0);
 const ensemble=Math.abs(sum)>=2?Math.sign(sum):0;
 return {directions:[trend,breakout,reversal,ensemble],exposure,vol,z,r20,r60};
}
function researchDataQuality(rows){
 const w=rows.slice(-252),n=w.length,flat=w.filter(x=>x.open===x.close&&x.high>x.low).length,zeroRange=w.filter(x=>x.high===x.low).length;
 return {sessions:n,flatOpenCloseRate:n?flat/n:null,flatRangeRate:n?zeroRange/n:null,ok:n>=200&&flat/n<=.2&&zeroRange/n<=.05,reason:n<200?"Historique insuffisant":flat/n>.2?"Ouvertures/clôtures identiques trop fréquentes":zeroRange/n>.05?"Fourchettes nulles trop fréquentes":"Contrôle qualité élémentaire réussi"};
}
function researchOutcome(row,next,direction,exposure){
 if(!valid(next.open)||!valid(next.close)||!valid(row.close)||!valid(next.high)||!valid(next.low)||next.high<=next.low||Math.abs(Math.log(next.open/row.close))>.25||Math.abs(Math.log(next.close/next.open))>.25)return null;
 const benchmark=next.close/next.open-1;
 return {gross:direction*exposure*benchmark,net:direction*exposure*benchmark-(direction?exposure*RESEARCH_COST:0),benchmark};
}
function researchMetrics(samples){
 const n=samples.length,active=samples.filter(x=>x.direction!==0);
 let equity=1,peak=1,dd=0,benchmark=1,profit=0,loss=0,wins=0;
 for(const x of samples){equity*=1+x.net;benchmark*=1+x.benchmark;peak=Math.max(peak,equity);dd=Math.max(dd,1-equity/peak);if(x.net>0){wins++;profit+=x.net;}else loss-=x.net;}
 const avg=n?samples.reduce((a,x)=>a+x.net,0)/n:0;
 const sd=n>1?Math.sqrt(samples.reduce((a,x)=>a+(x.net-avg)**2,0)/(n-1)):0;
 return {sessions:n,trades:active.length,netCompound:n?equity-1:null,benchmarkCompound:n?benchmark-1:null,maxDrawdown:n?dd:null,winRate:active.length?wins/active.length:null,profitFactor:loss>0?profit/loss:null,sharpeDaily:sd>0?avg/sd:null,costRoundTrip:RESEARCH_COST,scope:"retrospective fixed rules; last 252 completed sessions; no parameter selection; next open to close; not execution evidence"};
}
async function researchDaily(env,symbol,rows,t,bars,now){
 const db=env.FINANCE_MEMORY;if(rows.length<65)return;
 const quality=researchDataQuality(rows),samples=RESEARCH_RULES.map(()=>[]);
 if(quality.ok)for(let i=Math.max(60,rows.length-253);i<rows.length-1;i++){
  const f=researchFeatures(rows,i);if(!f)continue;
  for(let k=0;k<RESEARCH_RULES.length;k++){const direction=f.directions[k],o=researchOutcome(rows[i],rows[i+1],direction,f.exposure);if(o)samples[k].push({...o,direction});}
 }
 const f=researchFeatures(rows,rows.length-1),asof=rows.at(-1).session_ts;
 const pending=await db.prepare("SELECT * FROM research_daily_signals WHERE symbol=? AND status='pending' ORDER BY asof_ts LIMIT 30").bind(symbol).all();
 const idx=new Map(rows.map((x,i)=>[x.session_ts,i]));
 const writes=[];
 for(const a of pending.results||[]){const i=idx.get(a.asof_ts);if(i==null||!rows[i+1])continue;const n=rows[i+1],o=researchOutcome(rows[i],n,a.direction,a.exposure),status=n.session_ts<=a.issued_at?"late":Math.abs(price(rows[i])/a.reference_close-1)>.005?"revised":!researchDataQuality(rows.slice(0,i+1)).ok?"invalid":o?"resolved":"invalid";writes.push(db.prepare("UPDATE research_daily_signals SET status=?,target_ts=?,gross_return=?,net_return=?,benchmark_return=?,resolved_at=? WHERE symbol=? AND strategy=? AND version=? AND asof_ts=? AND status='pending'").bind(status,n.session_ts,status==="resolved"?o.gross:null,status==="resolved"?o.net:null,status==="resolved"?o.benchmark:null,now,symbol,a.strategy,a.version,a.asof_ts));}
 for(let k=0;k<RESEARCH_RULES.length;k++){const strategy=RESEARCH_RULES[k],m=researchMetrics(samples[k]);const direction=f?.directions[k]??null;
  writes.push(db.prepare("INSERT INTO research_daily_models(symbol,strategy,version,asof_ts,evaluated_at,payload) VALUES(?,?,?,?,?,?) ON CONFLICT(symbol,strategy,version) DO UPDATE SET asof_ts=excluded.asof_ts,evaluated_at=excluded.evaluated_at,payload=excluded.payload").bind(symbol,strategy,RESEARCH_VERSION,asof,now,JSON.stringify({...m,direction:quality.ok?direction:null,exposure:quality.ok?f?.exposure??null:null,volatility:f?.vol??null,quality,status:quality.ok?"research-only":"data-insufficient"})));
  if(quality.ok&&f&&asof===bars.at(-1)?.[0]&&asof===t.at(-1)&&now-asof>=0&&now-asof<129600)writes.push(db.prepare("INSERT OR IGNORE INTO research_daily_signals(symbol,strategy,version,asof_ts,issued_at,direction,exposure,reference_close) VALUES(?,?,?,?,?,?,?,?)").bind(symbol,strategy,RESEARCH_VERSION,asof,now,direction,f.exposure,price(rows.at(-1))));
 }
 if(writes.length)await db.batch(writes);
}


const RELATIVE_VERSION="relative-reversion-v1";
const RELATIVE_PAIRS=[["CL=F","BZ=F"],["GC=F","SI=F"],["ZW=F","ZC=F"],["^NDX","^GSPC"],["^GSPC","^DJI"],["EURUSD=X","GBPUSD=X"],["AUDUSD=X","NZDUSD=X"],["BTC-USD","ETH-USD"],["AAPL","MSFT"],["NVDA","AMD"]];
function pairStats(x,y){
 if(x.length!==y.length||x.length<2)return null;const n=x.length,avg=a=>a.reduce((s,v)=>s+v,0)/n,mx=avg(x),my=avg(y);
 const vx=avg(x.map(v=>(v-mx)**2)),vy=avg(y.map(v=>(v-my)**2)),cov=avg(x.map((v,i)=>(v-mx)*(y[i]-my)));
 if(vx<=1e-14||vy<=1e-14)return null;return {corr:clamp(cov/Math.sqrt(vx*vy),-1,1),beta:cov/vy,mx,my};
}
function pairFeatures(rows,i){
 if(i<60)return null;const w=rows.slice(i-60,i+1),x=w.map(r=>Math.log(r.a_close)),y=w.map(r=>Math.log(r.b_close));
 const rx=x.slice(1).map((v,j)=>v-x[j]),ry=y.slice(1).map((v,j)=>v-y[j]);
 if(rx.some(v=>!Number.isFinite(v)||Math.abs(v)>.25)||ry.some(v=>!Number.isFinite(v)||Math.abs(v)>.25))return null;
 const risk=pairStats(rx,ry),fit=pairStats(x.slice(0,-1),y.slice(0,-1));
 if(!risk||!fit||fit.beta<.25||fit.beta>2.5)return {corr:risk?.corr??null,direction:0,beta:null,z:null,exposure:0};
 const residual=x.slice(0,-1).map((v,j)=>v-fit.mx-fit.beta*(y[j]-fit.my));
 const sd=Math.sqrt(residual.reduce((s,v)=>s+v*v,0)/residual.length);
 const z=sd>1e-7?(x.at(-1)-fit.mx-fit.beta*(y.at(-1)-fit.my))/sd:null;
 const weights=[1/(1+fit.beta),fit.beta/(1+fit.beta)],vol=Math.sqrt(rx.reduce((s,v,j)=>s+(weights[0]*v-weights[1]*ry[j])**2,0)/rx.length);
 const direction=risk.corr>=.65&&z!==null&&Math.abs(z)>=2&&Math.abs(z)<=4?-Math.sign(z):0;
 return {corr:risk.corr,beta:fit.beta,z,direction,weights,exposure:vol>0?Math.min(1,.01/vol):0};
}
function evaluatePair(rows){
 const data=rows.filter(r=>["a_open","a_high","a_low","a_close","b_open","b_high","b_low","b_close"].every(k=>valid(r[k])));
 const qa=researchDataQuality(data.map(r=>({open:r.a_open,close:r.a_close,high:r.a_high,low:r.a_low})));
 const qb=researchDataQuality(data.map(r=>({open:r.b_open,close:r.b_close,high:r.b_high,low:r.b_low})));
 const last=data.at(-1),feature=pairFeatures(data,data.length-1);
 const recent=data.slice(-61),risk=recent.length>=31?pairStats(recent.slice(1).map((r,i)=>Math.log(r.a_close/recent[i].a_close)),recent.slice(1).map((r,i)=>Math.log(r.b_close/recent[i].b_close))):null;
 const quality={ok:qa.ok&&qb.ok,assetA:qa,assetB:qb,alignedSessions:data.length};
 const samples=[];
 if(quality.ok)for(let i=Math.max(60,data.length-253);i<data.length-1;i++){
  const f=pairFeatures(data,i),r=data[i+1];if(!f||r.a_high<=r.a_low||r.b_high<=r.b_low)continue;
  const a=r.a_close/r.a_open-1,b=r.b_close/r.b_open-1;if(!Number.isFinite(a)||!Number.isFinite(b)||Math.abs(a)>.25||Math.abs(b)>.25)continue;
  const gross=f.direction&&f.weights?f.direction*f.exposure*(f.weights[0]*a-f.weights[1]*b):0;
  samples.push({direction:f.direction,gross,net:gross-(f.direction?f.exposure*RESEARCH_COST:0),benchmark:0});
 }
 const m=researchMetrics(samples);
 return {asof:last?.session_ts??null,relative:{...m,benchmarkCompound:null,quality,corr:feature?.corr??null,beta:feature?.beta??null,z:feature?.z??null,status:quality.ok?"research-only":"data-insufficient",direction:null,scope:"fixed pairs; exact provider session timestamps; prior 60 sessions; two-leg next open-to-close simulation; cost 10bp on total gross exposure; not cointegration or live arbitrage"},risk:{correlation:quality.ok?risk?.corr??null:null,alignedReturns:Math.max(0,recent.length-1),quality,status:quality.ok&&risk?"indicative":"data-insufficient",scope:"historical daily return correlation; aligned provider timestamps; not intraday or portfolio positions"}};
}
async function refreshRelative(env,event){
 const p=RELATIVE_PAIRS[Math.floor((event.scheduledTime||Date.now())/1200000)%RELATIVE_PAIRS.length],db=env.FINANCE_MEMORY;
 const r=await db.prepare("SELECT a.session_ts,a.open a_open,a.high a_high,a.low a_low,a.close a_close,b.open b_open,b.high b_high,b.low b_low,b.close b_close FROM market_daily a JOIN market_daily b ON a.session_ts=b.session_ts WHERE a.symbol=? AND b.symbol=? ORDER BY a.session_ts DESC LIMIT 313").bind(...p).all();
 const m=evaluatePair((r.results||[]).reverse()),id=p.join("|"),now=nowSec();
 await db.batch([db.prepare("INSERT INTO research_relative_models(pair_id,version,asset_a,asset_b,asof_ts,evaluated_at,payload) VALUES(?,?,?,?,?,?,?) ON CONFLICT(pair_id,version) DO UPDATE SET asof_ts=excluded.asof_ts,evaluated_at=excluded.evaluated_at,payload=excluded.payload").bind(id,RELATIVE_VERSION,...p,m.asof,now,JSON.stringify(m.relative)),db.prepare("INSERT INTO research_risk_pairs(pair_id,asset_a,asset_b,asof_ts,evaluated_at,payload) VALUES(?,?,?,?,?,?) ON CONFLICT(pair_id) DO UPDATE SET asof_ts=excluded.asof_ts,evaluated_at=excluded.evaluated_at,payload=excluded.payload").bind(id,...p,m.asof,now,JSON.stringify(m.risk))]);
}

async function ingest(env,symbol,state){
 const now=nowSec();const db=env.FINANCE_MEMORY;
 await db.prepare("INSERT INTO ingest_state(symbol,last_attempt) VALUES(?,?) ON CONFLICT(symbol) DO UPDATE SET last_attempt=excluded.last_attempt").bind(symbol,now).run();
 try{
  const range=state?.last_success&&new Date().getUTCDay()!==0?"1mo":"5y";
  const url="https://query1.finance.yahoo.com/v8/finance/chart/"+encodeURIComponent(symbol)+"?interval=1d&range="+range;
  const r=await fetch(url,{headers:{"Accept":"application/json","User-Agent":"Mozilla/5.0 PGI Financial Pro"},signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw Error("Provider HTTP "+r.status);
  const j=await r.json(),a=j?.chart?.result?.[0],q=a?.indicators?.quote?.[0],t=a?.timestamp||[],adj=a?.indicators?.adjclose?.[0]?.adjclose||[];
  if(!q||!t.length)throw Error("No candles returned");
  const regular=a?.meta?.currentTradingPeriod?.regular;
  const bars=[];
  for(let i=0;i<t.length;i++){const ts=Number(t[i]);const complete=i<t.length-1||now-ts>=86400||(regular&&regular.start<=ts&&ts<=regular.end&&regular.end<=now&&regular.end-regular.start<=172800);if(!complete||!Number.isInteger(ts)||ts<=0||ts>now)continue;
   const o=q.open?.[i],h=q.high?.[i],l=q.low?.[i],c=q.close?.[i];if(![o,h,l,c].every(valid)||h<l||o<l||o>h||c<l||c>h)continue;
   const v=q.volume?.[i];bars.push([ts,o,h,l,c,valid(adj[i])?adj[i]:null,Number.isFinite(v)&&v>=0?Math.round(v):null]);}
  if(!bars.length)throw Error("No complete valid candles");
  const ins="INSERT INTO market_daily(symbol,session_ts,open,high,low,close,adj_close,volume,source,collected_at) SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),json_extract(value,'$[4]'),json_extract(value,'$[5]'),json_extract(value,'$[6]'),'Yahoo Finance daily',? FROM json_each(?) WHERE 1 ON CONFLICT(symbol,session_ts) DO UPDATE SET open=excluded.open,high=excluded.high,low=excluded.low,close=excluded.close,adj_close=excluded.adj_close,volume=excluded.volume,collected_at=excluded.collected_at WHERE market_daily.open IS NOT excluded.open OR market_daily.high IS NOT excluded.high OR market_daily.low IS NOT excluded.low OR market_daily.close IS NOT excluded.close OR market_daily.adj_close IS NOT excluded.adj_close OR market_daily.volume IS NOT excluded.volume";
  for(let i=0;i<bars.length;i+=150)await db.prepare(ins).bind(symbol,now,JSON.stringify(bars.slice(i,i+150))).run();
  const rr=await db.prepare("SELECT session_ts,open,high,low,close,adj_close FROM market_daily WHERE symbol=? ORDER BY session_ts DESC LIMIT 1000").bind(symbol).all();
  const rows=(rr.results||[]).reverse();
  await db.prepare("UPDATE ingest_state SET last_success=?,rows_added=?,last_error=NULL WHERE symbol=?").bind(now,rows.length,symbol).run();
  const model=fit(rows);
  if(model)await db.prepare("INSERT INTO model_state(symbol,model_version,trained_at,train_count,validation_count,holdout_count,payload) VALUES(?,?,?,?,?,?,?) ON CONFLICT(symbol) DO UPDATE SET model_version=excluded.model_version,trained_at=excluded.trained_at,train_count=excluded.train_count,validation_count=excluded.validation_count,holdout_count=excluded.holdout_count,payload=excluded.payload").bind(symbol,VERSION,now,model.train,model.validation,model.holdoutCount,JSON.stringify(model)).run();
  const pending=await db.prepare("SELECT asof_ts,issued_at,model_version,horizon_sessions,reference_close FROM forecast_log WHERE symbol=? AND status='pending' ORDER BY asof_ts LIMIT 30").bind(symbol).all();
  const idx=new Map(rows.map((x,i)=>[x.session_ts,i]));
  for(const p of pending.results||[]){const i=idx.get(p.asof_ts);if(i==null||!rows[i+p.horizon_sessions])continue;const n=rows[i+p.horizon_sessions],base=p.reference_close,revision=valid(base)&&Math.abs(price(rows[i])/base-1)>.005;const outcome=valid(base)&&!revision?price(n)/base-1:null;const status=outcome==null?"revised":n.session_ts>p.issued_at?"resolved":"late";await db.prepare("UPDATE forecast_log SET status=?,realized_return=?,realized_ts=? WHERE symbol=? AND asof_ts=? AND horizon_sessions=? AND model_version=?").bind(status,outcome,n.session_ts,symbol,p.asof_ts,p.horizon_sessions,p.model_version).run();}
  let forecastStatus="Aucun modèle ou historique récent exploitable";
  const issue=async (m,h,v)=>db.prepare("INSERT OR IGNORE INTO forecast_log(symbol,asof_ts,horizon_sessions,model_version,p_up,reference_close,issued_at,baseline_p) VALUES(?,?,?,?,?,?,?,?)").bind(symbol,m.asof,h,v,m.shadowP,price(rows.at(-1)),now,m.prior).run();
  if(model&&Number.isFinite(model.shadowP)&&model.asof===bars.at(-1)?.[0]&&now-model.asof>=0&&now-model.asof<129600){
   const later=t.filter(ts=>Number.isInteger(ts)&&ts>model.asof&&ts<=now);
   if(model.asof===t.at(-1)){
    await issue(model,1,VERSION);forecastStatus="J+1 enregistré ; qualification prospective à confirmer";
   }else if(later.length===1&&later[0]===t.at(-1)){
    // The following bar has already started. Do not backdate a J+1 forecast.
    // The separate two-session research model uses only completed candles.
    const h2=fit(rows,2);
    if(h2&&Number.isFinite(h2.shadowP)){await issue(h2,2,VERSION+"-h2-shadow");forecastStatus="J+2 expérimental enregistré ; J+1 trop tard";}
    else forecastStatus="J+1 trop tard ; J+2 non calculable";
   }else forecastStatus="Séances déjà commencées ou historique incohérent";
  }else if(model)forecastStatus="Historique trop ancien, incomplet ou caractéristiques non valides";
  await db.prepare("UPDATE ingest_state SET forecast_status=?,forecast_checked_at=? WHERE symbol=?").bind(forecastStatus,now,symbol).run();
  try{await researchDaily(env,symbol,rows,t,bars,now);}catch(e){console.error("researchDaily",symbol,String(e.message).slice(0,150));}
 }catch(e){await db.prepare("UPDATE ingest_state SET last_error=?,forecast_status=?,forecast_checked_at=? WHERE symbol=?").bind(String(e.message).slice(0,200),"Erreur de collecte ou de calcul",now,symbol).run();}
}
async function refresh(env){
 const result=await env.FINANCE_MEMORY.prepare("SELECT symbol,last_attempt,last_success FROM ingest_state").all(),states=new Map((result.results||[]).map(x=>[x.symbol,x]));
 const eligible=SYMBOLS.filter(s=>nowSec()-(states.get(s)?.last_attempt||0)>20*3600).sort((a,b)=>(states.get(a)?.last_attempt||0)-(states.get(b)?.last_attempt||0)).slice(0,1);
 for(const symbol of eligible)await ingest(env,symbol,states.get(symbol));
}
export default {
 async scheduled(event,env,ctx){ctx.waitUntil((async()=>{await refresh(env);try{await refreshRelative(env,event);}catch(e){console.error('relative research',String(e.message).slice(0,120));}})());},
 async fetch(req,env,ctx){
  const u=new URL(req.url);
  const headers={"Content-Type":"application/json; charset=utf-8","Access-Control-Allow-Origin":"https://clairvoyancemedium.github.io","Cache-Control":"public,max-age=600"};
  if(req.method!=="GET")return new Response(JSON.stringify({error:"Read only"}),{status:405,headers});
  if(u.pathname==="/health")return new Response(JSON.stringify({ok:true,version:VERSION,universe:SYMBOLS.length,memory:!!env.FINANCE_MEMORY}),{headers});
  if(u.pathname==="/research"){const symbol=(u.searchParams.get("symbol")||"").toUpperCase();if(!SYMBOLS.includes(symbol))return new Response(JSON.stringify({error:"Instrument invalide"}),{status:400,headers});const r=await env.FINANCE_MEMORY.prepare("SELECT strategy,version,asof_ts,evaluated_at,payload FROM research_daily_models WHERE symbol=? ORDER BY strategy").bind(symbol).all();return new Response(JSON.stringify({ok:true,symbol,researchOnly:true,models:(r.results||[]).map(x=>({...x,payload:JSON.parse(x.payload)}))}),{headers});}
  if(u.pathname==="/relative"){const r=await env.FINANCE_MEMORY.prepare("SELECT p.pair_id,p.asset_a,p.asset_b,p.asof_ts,p.evaluated_at,p.payload,r.payload AS risk_payload FROM research_relative_models p LEFT JOIN research_risk_pairs r ON p.pair_id=r.pair_id ORDER BY p.pair_id LIMIT 20").all();return new Response(JSON.stringify({ok:true,researchOnly:true,pairs:(r.results||[]).map(x=>({...x,payload:JSON.parse(x.payload),risk_payload:x.risk_payload?JSON.parse(x.risk_payload):null}))}),{headers});}
  if(u.pathname!=="/models")return new Response(JSON.stringify({error:"Not found"}),{status:404,headers});
  const key=new Request(u.origin+"/models?version="+VERSION);try{const cached=await caches.default.match(key);if(cached)return cached;}catch{}
  const r=await env.FINANCE_MEMORY.prepare("SELECT m.symbol,m.model_version,m.trained_at,m.payload,f.issued_at AS issued_at,f.p_up AS issued_p_up,f.reference_close AS reference_close FROM model_state m LEFT JOIN forecast_log f ON f.symbol=m.symbol AND f.model_version=m.model_version AND f.horizon_sessions=1 AND f.asof_ts=CAST(json_extract(m.payload,'$.asof') AS INTEGER) AND f.status='pending'").all();
  const stats=await env.FINANCE_MEMORY.prepare("SELECT symbol,model_version,COUNT(*) AS n,AVG((p_up-CASE WHEN realized_return>0 THEN 1.0 ELSE 0.0 END)*(p_up-CASE WHEN realized_return>0 THEN 1.0 ELSE 0.0 END)) AS brier,AVG((baseline_p-CASE WHEN realized_return>0 THEN 1.0 ELSE 0.0 END)*(baseline_p-CASE WHEN realized_return>0 THEN 1.0 ELSE 0.0 END)) AS baseline_brier,AVG(CASE WHEN (p_up>=0.5 AND realized_return>0) OR (p_up<0.5 AND realized_return<=0) THEN 1.0 ELSE 0.0 END) AS accuracy FROM forecast_log WHERE status='resolved' AND realized_return IS NOT NULL AND baseline_p IS NOT NULL AND realized_ts>=? GROUP BY symbol,model_version").bind(nowSec()-90*86400).all();
  const bySymbol=new Map((stats.results||[]).map(x=>[x.symbol+"|"+x.model_version,x]));
  const models=(r.results||[]).map(x=>{const p=JSON.parse(x.payload),a=bySymbol.get(x.symbol+"|"+x.model_version);const count=a?.n||0,brier=a?.brier??null,baselineBrier=a?.baseline_brier??null,accuracy=a?.accuracy??null;const qualified=count>=30&&Number.isFinite(brier)&&Number.isFinite(baselineBrier)&&brier<baselineBrier-.005&&accuracy>=.55;
  const usable=p.validated&&x.model_version===VERSION&&qualified&&x.issued_at&&nowSec()-x.issued_at>=0&&nowSec()-x.issued_at<=129600&&Number.isFinite(x.issued_p_up);
  return {symbol:x.symbol,trainedAt:x.trained_at,asof:p.asof,horizonSessions:p.horizonSessions,validated:p.validated,pUp:usable?x.issued_p_up:null,issuedAt:x.issued_at||null,referenceClose:x.reference_close??null,holdoutCount:p.holdoutCount,holdout:p.holdout,baseline:p.baseline,prospective:{count,brier,baselineBrier,accuracy,qualified,windowDays:90}};});
  const res=new Response(JSON.stringify({version:VERSION,models}),{headers});ctx.waitUntil(caches.default.put(key,res.clone()).catch(()=>{}));return res;
 }
};
