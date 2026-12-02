/**
 * PGI Financial Pro — synchronisation directe Cloudflare -> Google Sheets
 * Installer dans Extensions > Apps Script du classeur PGI, puis exécuter installerPGI.
 * Aucun identifiant privé dans le code. La clé reste dans Connexion Cloudflare!B2.
 * Ne jamais publier ce projet Apps Script en application Web.
 */
const PGI_BASE="https://pgi-financial-sheets.clairvoyance1998.workers.dev/export/";
const PGI_FEEDS=[
 ["storage.csv",0,2,7,4,9,"Indicateur",1],
 ["history.csv",101,2,13,11,5001,"Clé",4],
 ["forecasts.csv",102,2,11,9,3001,"Clé",1],
 ["results.csv",103,2,11,9,3001,"Clé",1],
 ["models.csv",104,2,15,13,200,"Instrument",1],
 ["stats.csv",105,2,9,7,200,"Instrument",4],
 ["supervision.csv",106,2,14,7,200,"Instrument",1],
 ["recent.csv",107,2,13,11,1501,"Clé",4],
 ["signals.csv",110,2,1,24,3001,"Identifiant",1],
 ["strategies.csv",111,2,1,16,200,"Stratégie",1],
 ["forecast-quality.csv",112,2,1,10,200,"Modèle",1],
 ["research-models.csv",113,2,1,17,300,"Instrument",1],
 ["research-prospective.csv",114,2,1,14,3001,"Instrument",1],
 ["relative.csv","Valeur relative",2,1,14,101,"Paire",1]
];
function pgiSheet_(ss,id){return typeof id==="number"?ss.getSheets().find(s=>s.getSheetId()===id):ss.getSheetByName(id);}
function pgiSetup_(ss){
 const settings=ss.getSheetByName("Connexion Cloudflare"),dashboard=pgiSheet_(ss,0);
 if(!settings||!dashboard||!ss.getName().includes("PGI Financial Pro"))throw Error("Classeur PGI Financial Pro non reconnu.");
 if(String(settings.getRange("B2").getValue()).trim().length<32)throw Error("Clé de lecture Cloudflare absente ou trop courte.");
 let r=ss.getSheetByName("Valeur relative");
 if(!r){r=ss.insertSheet("Valeur relative");r.getRange("A1").setValue("Recherche uniquement : corrélations et simulations historiques, aucun ordre.");r.setFrozenRows(2);r.setColumnWidths(1,14,155);r.getRange("A2:N2").setFontWeight("bold").setBackground("#14243b").setFontColor("#ffffff").setWrap(true);r.getRange("J3:L103").setNumberFormat("0.00%");}
 let h=ss.getSheetByName("Synchronisation directe");
 if(!h){h=ss.insertSheet("Synchronisation directe");h.getRange("A1").setValue("PGI — SYNCHRONISATION NATIVE GOOGLE");h.getRange("A2:B4").setValues([["État","NON EXÉCUTÉ"],["Dernière tentative UTC",""],["Dernière réussite complète UTC",""]]);h.getRange("A6:E6").setValues([["Flux","État","Dernière réussite UTC","Lignes de données","Détail"]]).setFontWeight("bold").setBackground("#14243b").setFontColor("#ffffff");h.setFrozenRows(6);h.setColumnWidth(1,220);h.setColumnWidth(2,170);h.setColumnWidth(3,210);h.setColumnWidth(4,120);h.setColumnWidth(5,390);}
 return {settings,dashboard,h};
}
function installerPGI(){
 const ss=SpreadsheetApp.getActiveSpreadsheet();if(!ss)throw Error("Ouvrir Apps Script depuis le classeur PGI.");
 pgiSetup_(ss);const props=PropertiesService.getScriptProperties();props.setProperty("pgi.spreadsheet",ss.getId());
 // Ne modifie que les déclencheurs appartenant à cette fonction.
 const own=ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==="synchroniserPGI");
 if(!own.length)ScriptApp.newTrigger("synchroniserPGI").timeBased().everyHours(1).create();
 else own.slice(1).forEach(t=>ScriptApp.deleteTrigger(t));
 synchroniserPGI();
}
function pgiValue_(v){
 if(v===null||v===undefined)return "";
 if(typeof v==="number"){if(!Number.isFinite(v))throw Error("Valeur numérique invalide");return v;}
 if(typeof v==="boolean")return v;
 if(typeof v!=="string")throw Error("Type de cellule invalide");
 // Ne jamais interpréter une donnée distante comme une formule.
 return /^[\s]*[=+\-@]/.test(v)?"'"+v:v;
}
function pgiValidate_(spec,response,now){
 const [route,, , ,width,maxRows,header]=spec;
 if(response.getResponseCode()!==200)throw Error("HTTP "+response.getResponseCode());
 let body;try{body=JSON.parse(response.getContentText());}catch(e){throw Error("Réponse JSON invalide");}
 const ts=Date.parse(body.generatedAt);
 if(body.ok!==true||body.schema!==1||body.feed!==route||!Number.isFinite(ts)||Math.abs(now-ts)>15*60000||!Array.isArray(body.rows)||body.rows.length<1||body.rows.length>maxRows||body.rows[0][0]!==header||body.rows.some(r=>!Array.isArray(r)||r.length!==width))throw Error("Schéma ou fraîcheur invalide");
 if(route==="storage.csv"&&(body.rows.length!==9||!Number.isFinite(body.rows[1][1])))throw Error("Indicateurs incomplets");
 if(["history.csv","recent.csv","forecasts.csv","results.csv","signals.csv","relative.csv"].includes(route)){const keys=body.rows.slice(1).map(r=>r[0]);if(keys.some(k=>typeof k!=="string"||!k)||new Set(keys).size!==keys.length)throw Error("Clés manquantes ou dupliquées");}
 return {values:body.rows.map(r=>r.map(pgiValue_)),generatedAt:body.generatedAt};
}
function pgiWrite_(ss,spec,parsed,props){
 const [route,id,row,col,width,maxRows]=spec,sh=pgiSheet_(ss,id);
 if(!sh||sh.getMaxRows()<row+maxRows-1||sh.getMaxColumns()<col+width-1)throw Error("Zone de destination insuffisante");
 const anchor=sh.getRange(row,col),formula=anchor.getFormula();
 if(formula&&!/IMPORTDATA/i.test(formula))throw Error("Formule non gérée : aucune modification");
 const stored=props.getProperty("pgi.rows."+route);
 let oldN=Number(stored||0);
 // À la première installation, reprendre la taille de la copie directe déjà présente.
 // Seule la colonne-clé dans le rectangle explicitement réservé est inspectée.
 if(stored==null&&!formula){const values=sh.getRange(row,col,maxRows,1).getValues();for(let i=values.length-1;i>=0;i--)if(values[i][0]!==""&&values[i][0]!=null){oldN=i+1;break;}}
 if(oldN<0||oldN>maxRows||!Number.isInteger(oldN))throw Error("Historique de taille invalide");
 // Les zones réservées à IMPORTDATA sont remplacées uniquement après validation complète.
 // Le rectangle écrit couvre aussi l'ancienne longueur pour éviter les lignes périmées.
 const n=Math.max(oldN,parsed.values.length),values=parsed.values.slice();
 while(values.length<n)values.push(Array(width).fill(""));
 if(formula)anchor.clearContent();
 try{sh.getRange(row,col,n,width).setValues(values);}
 catch(e){if(formula)try{anchor.setFormula(formula);}catch(_){}throw Error("Écriture Google Sheets refusée");}
 SpreadsheetApp.flush();
 const normalize=v=>typeof v==="string"?v.replace(/^'/,""):v instanceof Date?v.toISOString():v;
 const observedHeader=sh.getRange(row,col,1,width).getValues()[0];
 const headerOk=parsed.values[0].every((v,i)=>String(normalize(v))===String(normalize(observedHeader[i])));
 const lastKey=sh.getRange(row+parsed.values.length-1,col).getValue();
 const lastOk=String(normalize(lastKey))===String(normalize(parsed.values[parsed.values.length-1][0]));
 const clearedOk=n===parsed.values.length||sh.getRange(row+n-1,col).getValue()==="";
 if(!headerOk||!lastOk||!clearedOk)throw Error("Contrôle écriture non confirmé");
 props.setProperty("pgi.rows."+route,String(parsed.values.length));
}
function synchroniserPGI(){
 const lock=LockService.getScriptLock();if(!lock.tryLock(5000))return;
 let h,dashboard;
 try{
  const props=PropertiesService.getScriptProperties(),id=props.getProperty("pgi.spreadsheet");if(!id)throw Error("Installation requise.");
  const ss=SpreadsheetApp.openById(id),setup=pgiSetup_(ss);h=setup.h;dashboard=setup.dashboard;
  const now=Date.now(),stamp=new Date(now).toISOString();
  const key=String(setup.settings.getRange("B2").getValue()).trim();
  const symbol=String(setup.settings.getRange("B3").getValue()).trim().toUpperCase();
  if(!/^[A-Z0-9.^=\-]{1,32}$/.test(symbol))throw Error("Instrument historique B3 invalide.");
  h.getRange("B2:B3").setValues([["EN COURS"],[stamp]]);
  dashboard.getRange("B11").setValue("SYNCHRONISATION DIRECTE EN COURS");
  dashboard.getRange("D11:E11").setValues([[stamp,"Apps Script natif — Cloudflare D1"]]);
  const work=[],results=new Map();
  for(const spec of PGI_FEEDS){
   const [route,,,,,,,hours]=spec,prev=props.getProperty("pgi.last."+route),age=now-Date.parse(prev||"");
   const changed=route==="history.csv"&&props.getProperty("pgi.history.symbol")!==symbol;
   if(!changed&&prev&&age>=0&&age<hours*3600000-60000){results.set(route,[route,"CONSERVÉ",prev,Math.max(0,Number(props.getProperty("pgi.rows."+route)||0)-1),"Cadence de collecte respectée"]);continue;}
   work.push(spec);
  }
  for(let i=0;i<work.length;i+=3){
   const group=work.slice(i,i+3);
   // Clé transmise uniquement dans un en-tête HTTPS, sans URL ni journal contenant le secret.
   const requests=group.map(spec=>({url:PGI_BASE+spec[0]+"?format=json"+(spec[0]==="history.csv"?"&symbol="+encodeURIComponent(symbol):""),method:"get",headers:{Authorization:"Bearer "+key,Accept:"application/json"},muteHttpExceptions:true,followRedirects:false}));
   let responses;try{responses=UrlFetchApp.fetchAll(requests);}catch(e){responses=[];}
   for(let k=0;k<group.length;k++){
    const spec=group[k],route=spec[0];
    try{
     if(!responses[k])throw Error("Connexion distante indisponible");
     const parsed=pgiValidate_(spec,responses[k],Date.now());pgiWrite_(ss,spec,parsed,props);
     props.setProperty("pgi.last."+route,parsed.generatedAt);
     if(route==="history.csv")props.setProperty("pgi.history.symbol",symbol);
     results.set(route,[route,"ACTUALISÉ",parsed.generatedAt,parsed.values.length-1,"Lecture D1 et écriture directe"]);
    }catch(e){const msg=String(e.message||"");const safe=/^(HTTP \d{3}|Réponse JSON invalide|Schéma ou fraîcheur invalide|Indicateurs incomplets|Zone de destination insuffisante|Formule non gérée : aucune modification|Historique de taille invalide|Écriture Google Sheets refusée|Connexion distante indisponible|Valeur numérique invalide|Type de cellule invalide|Clés manquantes ou dupliquées|Contrôle écriture non confirmé)$/.test(msg)?msg:"Erreur de synchronisation";results.set(route,[route,"ERREUR",props.getProperty("pgi.last."+route)||"",Math.max(0,Number(props.getProperty("pgi.rows."+route)||0)-1),safe+" ; vérifier les données, aucun succès déclaré"]);}
   }
  }
  const lines=PGI_FEEDS.map(s=>results.get(s[0])),errors=lines.filter(x=>x[1]==="ERREUR").length;
  h.getRange(7,1,lines.length,5).setValues(lines);h.getRange("B2").setValue(errors?"PARTIEL — "+errors+" flux en erreur":"OPÉRATIONNEL");
  if(!errors)h.getRange("B4").setValue(new Date().toISOString());
  const completed=new Date().toISOString();
  dashboard.getRange("B11").setValue(errors?"SYNC DIRECTE PARTIELLE — "+errors+" ERREUR(S)":"SYNC DIRECTE OK — "+completed);
  dashboard.getRange("D11:E11").setValues([[completed,"Apps Script natif — Cloudflare D1"]]);
  setup.settings.getRange("B4").setValue(errors?"SYNC DIRECTE PARTIELLE":"SYNC DIRECTE OK");
  SpreadsheetApp.flush();
 }catch(e){
  if(h)h.getRange("B2").setValue("ERREUR — vérifier la configuration");
  if(dashboard)dashboard.getRange("B11").setValue("SYNC DIRECTE — ERREUR");
  throw Error("Synchronisation PGI interrompue ; vérifier le tableau de supervision, sans divulguer la clé.");
 }finally{lock.releaseLock();}
}
function desinstallerDeclencheurPGI(){ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==="synchroniserPGI").forEach(t=>ScriptApp.deleteTrigger(t));}
