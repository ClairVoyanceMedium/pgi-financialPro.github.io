
const feeds={
 "signals.csv":{headers:["Identifiant","Stratégie","Instrument","Détection UTC","Sens","Score","Cotation UTC","Entrée","Zone basse","Zone haute","Objectif","Stop","Validité UTC","Sortie limite UTC","Statut","Motif","Entrée simulée UTC","Prix simulé","Sortie simulée UTC","Prix sortie","Rendement brut simulé","Évalué UTC","Éligible Flash","Canal"],sql:"SELECT * FROM trade_signal_log ORDER BY observed_at DESC LIMIT 3000",map:r=>{let c={};try{c=JSON.parse(r.context_json||"{}")}catch{}return [r.id,r.strategy,r.symbol,ms(r.observed_at),r.direction,r.score,ms(r.quote_at),r.entry,r.entry_min,r.entry_max,r.target,r.stop,ms(r.entry_until),ms(r.exit_by),r.status,r.reason,ms(r.fill_at),r.fill_price,ms(r.exit_at),r.exit_price,r.gross_return,ms(r.resolved_at),c.flashEligible?"OUI":"NON",c.channel]}},
 "strategies.csv":{headers:["Stratégie","Décisions","Rejetées","Plans émis","En attente","Simulations résolues","Sans entrée","Ambiguës","Données insuffisantes","Taux gagnant brut simulé","Rendement moyen brut simulé"],sql:"SELECT strategy,COUNT(*) AS n,SUM(status='rejected') AS rejected,SUM(status!='rejected') AS plans,SUM(status='pending') AS pending,COUNT(gross_return) AS resolved,SUM(status='no_fill') AS nofill,SUM(status='ambiguous') AS ambiguous,SUM(status='insufficient_data') AS insufficient,AVG(CASE WHEN gross_return IS NOT NULL THEN CASE WHEN gross_return>0 THEN 1.0 ELSE 0.0 END END) AS win,AVG(gross_return) AS avgret FROM trade_signal_log GROUP BY strategy ORDER BY strategy",map:r=>[r.strategy,r.n,r.rejected,r.plans,r.pending,r.resolved,r.nofill,r.ambiguous,r.insufficient,r.win,r.avgret]},

 "storage.csv":{headers:["Indicateur","Valeur","Unité","Horodatage UTC"],sql:"SELECT (SELECT COUNT(*) FROM market_daily) AS observations,(SELECT COUNT(*) FROM ingest_state WHERE last_success IS NOT NULL) AS collected,(SELECT COUNT(*) FROM ingest_state) AS attempted,(SELECT COUNT(*) FROM model_state) AS models,(SELECT COUNT(*) FROM model_state WHERE json_extract(payload,'$.validated')=1) AS validated,(SELECT COUNT(*) FROM forecast_log) AS forecasts,(SELECT COUNT(*) FROM forecast_log WHERE status='resolved') AS resolved,(SELECT COUNT(*) FROM ingest_state WHERE last_error IS NOT NULL) AS errors",map:(r,t)=>r},
 "forecasts.csv":{headers:["Clé","Instrument","Session UTC","Horizon séances","Version","P(hausse)","Cours de référence","Émission UTC","Statut"],sql:"SELECT symbol,asof_ts,horizon_sessions,model_version,p_up,reference_close,issued_at,status FROM forecast_log ORDER BY asof_ts DESC,symbol LIMIT 3000",map:r=>[r.symbol+'|'+r.asof_ts+'|'+r.horizon_sessions+'|'+r.model_version,r.symbol,iso(r.asof_ts),r.horizon_sessions,r.model_version,r.p_up,r.reference_close,iso(r.issued_at),r.status]},
 "results.csv":{headers:["Clé","Instrument","Session UTC","Horizon séances","Version","P(hausse)","Rendement réalisé","Résolution UTC","Statut"],sql:"SELECT symbol,asof_ts,horizon_sessions,model_version,p_up,realized_return,realized_ts,status FROM forecast_log WHERE status!='pending' ORDER BY asof_ts DESC,symbol LIMIT 3000",map:r=>[r.symbol+'|'+r.asof_ts+'|'+r.horizon_sessions+'|'+r.model_version,r.symbol,iso(r.asof_ts),r.horizon_sessions,r.model_version,r.p_up,r.realized_return,iso(r.realized_ts),r.status]},
 "models.csv":{headers:["Instrument","Version","Entraîné UTC","Entraînement","Validation","Hors échantillon","Validé","P(hausse) historique","Log-loss","Référence log-loss","Brier","Référence Brier","Erreur calibration"],sql:"SELECT symbol,model_version,trained_at,train_count,validation_count,holdout_count,payload FROM model_state ORDER BY symbol",map:r=>{const p=JSON.parse(r.payload);return [r.symbol,r.model_version,iso(r.trained_at),r.train_count,r.validation_count,r.holdout_count,p.validated?"OUI":"NON",p.pUp,p.holdout?.logloss,p.baseline?.logloss,p.holdout?.brier,p.baseline?.brier,p.holdout?.ece]}},
 "stats.csv":{headers:["Instrument","Observations","Première session UTC","Dernière session UTC","Prévisions résolues","Précision directionnelle","Brier prospectif"],sql:"WITH m AS (SELECT symbol,COUNT(*) AS n,MIN(session_ts) AS first,MAX(session_ts) AS last FROM market_daily GROUP BY symbol), f AS (SELECT symbol,COUNT(*) AS n,AVG(CASE WHEN (p_up>=0.5 AND realized_return>0) OR (p_up<0.5 AND realized_return<=0) THEN 1.0 ELSE 0.0 END) AS accuracy,AVG((p_up-CASE WHEN realized_return>0 THEN 1.0 ELSE 0.0 END)*(p_up-CASE WHEN realized_return>0 THEN 1.0 ELSE 0.0 END)) AS brier FROM forecast_log WHERE status='resolved' AND realized_return IS NOT NULL GROUP BY symbol) SELECT m.*,f.n AS resolved,f.accuracy,f.brier FROM m LEFT JOIN f USING(symbol) ORDER BY m.symbol",map:r=>[r.symbol,r.n,iso(r.first),iso(r.last),r.resolved??0,r.accuracy,r.brier]},
 "supervision.csv":{headers:["Instrument","Dernière tentative UTC","Dernier succès UTC","Observations","Dernière erreur"],sql:"SELECT symbol,last_attempt,last_success,rows_added,last_error FROM ingest_state ORDER BY symbol",map:r=>[r.symbol,iso(r.last_attempt),iso(r.last_success),r.rows_added,r.last_error]},
 "recent.csv":{headers:["Clé","Instrument","Session UTC","Ouverture","Plus haut","Plus bas","Clôture","Clôture ajustée","Volume","Source","Collecte UTC"],sql:"SELECT * FROM market_daily ORDER BY collected_at DESC,symbol,session_ts DESC LIMIT 1500",map:r=>[r.symbol+'|'+r.session_ts,r.symbol,iso(r.session_ts),r.open,r.high,r.low,r.close,r.adj_close,r.volume,r.source,iso(r.collected_at)]}
};
function ms(t){return Number.isFinite(t)&&t>0?new Date(t).toISOString():"";}
function iso(t){return Number.isFinite(t)&&t>0?new Date(t*1000).toISOString():"";}
function csv(v){if(v==null)return "";if(typeof v==="number")return Number.isFinite(v)?String(v):"";let s=String(v);if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
function equal(a,b){if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
export default {async fetch(req,env,ctx){
 const u=new URL(req.url);
 if(req.method!=="GET")return new Response("Method not allowed",{status:405});
 if(typeof env.SHEETS_READ_TOKEN!=="string"||env.SHEETS_READ_TOKEN.length<32||!equal(u.searchParams.get("token"),env.SHEETS_READ_TOKEN))return new Response("Unauthorized",{status:401,headers:{"Cache-Control":"no-store"}});
 if(!u.pathname.startsWith("/export/"))return new Response("Not found",{status:404});
 const key=u.pathname.split("/").pop();
 let feed,statement;
 if(key==="history.csv"){
   const symbol=(u.searchParams.get("symbol")||"").trim().toUpperCase();
   if(!/^[A-Z0-9.^=\-]{1,32}$/.test(symbol))return new Response("Invalid instrument",{status:400,headers:{"Cache-Control":"no-store"}});
   feed=feeds["recent.csv"];
   statement=env.FINANCE_MEMORY.prepare("SELECT symbol,session_ts,open,high,low,close,adj_close,volume,source,collected_at FROM market_daily WHERE symbol=? ORDER BY session_ts DESC LIMIT 5000").bind(symbol);
 }else{
   if(!Object.hasOwn(feeds,key))return new Response("Not found",{status:404});
   feed=feeds[key];statement=env.FINANCE_MEMORY.prepare(feed.sql);
 }
 try{const d=await statement.all(),t=new Date().toISOString();
 const results=d.results||[];
 const metricRows=key==="storage.csv"&&results.length?[
 ["Observations historiques",results[0].observations,"lignes",t],["Instruments collectés",results[0].collected,"instruments",t],["Instruments tentés",results[0].attempted,"instruments",t],["Modèles entraînés",results[0].models,"modèles",t],["Modèles validés",results[0].validated,"modèles",t],["Prévisions enregistrées",results[0].forecasts,"prévisions",t],["Prévisions résolues",results[0].resolved,"prévisions",t],["Erreurs de collecte",results[0].errors,"instruments",t]
 ]:results.map(r=>feed.map(r,t));
 const lines=[feed.headers,...metricRows].map(row=>row.map(csv).join(",")).join("\r\n")+"\r\n";
 const res=new Response(lines,{headers:{"Content-Type":"text/csv; charset=utf-8","Cache-Control":"private, max-age=300","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
 return res;
 }catch(e){return new Response("Export unavailable",{status:503,headers:{"Cache-Control":"no-store"}});}
}};
