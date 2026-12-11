/* PGI Financial Pro — local neural French speech, isolated worker.
   Piper Siwis medium (French), pinned model and runtime. No text leaves device. */
"use strict";
const ORT="https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/";
const PHON="https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/";
const MODEL="https://huggingface.co/diffusionstudio/piper-voices/resolve/840e38a7e26d813bd6221b78cfbaefa3585b3f71/fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx";
const CACHE="pgi-neural-voice-siwis-v1";
let bootPromise=null,modelConfig=null,session=null,phonData=null,phonWasm=null,last=null,chain=Promise.resolve();
function status(stage,extra={}){self.postMessage({type:"progress",stage,...extra});}
async function load(url){
 let c=null;try{c=await caches.open(CACHE);const old=await c.match(url);if(old)return await old.arrayBuffer();}catch{}
 const res=await fetch(url,{mode:"cors",credentials:"omit"});
 if(!res.ok)throw Error("Téléchargement voix: HTTP "+res.status);
 const buffer=await res.arrayBuffer();
 if(c)try{await c.put(url,new Response(buffer,{headers:{"Content-Type":"application/octet-stream"}}));}catch{}
 return buffer;
}
async function init(){
 if(session)return;
 if(bootPromise)return bootPromise;
 bootPromise=(async()=>{
  status("runtime");
  importScripts(ORT+"ort.wasm.min.js",PHON+"piper_phonemize.js");
  if(typeof ort==="undefined"||typeof createPiperPhonemize!=="function")throw Error("Runtime vocal indisponible");
  ort.env.wasm.numThreads=1;
  ort.env.wasm.wasmPaths=ORT;
  status("download");
  const [config,model,data,wasm]=await Promise.all([load(MODEL+".json"),load(MODEL),load(PHON+"piper_phonemize.data"),load(PHON+"piper_phonemize.wasm")]);
  modelConfig=JSON.parse(new TextDecoder().decode(config));
  if(modelConfig.espeak?.voice!=="fr")throw Error("Voix française invalide");
  phonData=data;phonWasm=wasm;
  status("initializing");
  session=await ort.InferenceSession.create(model,{executionProviders:["wasm"],graphOptimizationLevel:"all"});
  status("ready");
 })();
 try{await bootPromise;}catch(e){bootPromise=null;session=null;throw e;}
}
async function phonemes(text){
 const groups=[];
 const module=await createPiperPhonemize({
  noInitialRun:true,
  wasmBinary:new Uint8Array(phonWasm),
  getPreloadedPackage:()=>phonData.slice(0),
  locateFile:name=>PHON+name,
  print:line=>{try{const data=JSON.parse(line);if(Array.isArray(data.phoneme_ids)&&data.phoneme_ids.length)groups.push(data.phoneme_ids);}catch{}},
  printErr:()=>{}
 });
 module.callMain(["-l",modelConfig.espeak.voice,"--input",JSON.stringify([{text}]),"--espeak_data","/espeak-ng-data"]);
 if(!groups.length)throw Error("Phonèmes français non disponibles");
 return groups;
}
// Preserve punctuation and line boundaries for clear, separate spoken phrases.
function passages(text){
 const parts=String(text).trim().split(/\n+|(?<=[.!?;])\s+/);
 const out=[];
 for(const part of parts){
  let chunk="";
  for(const word of part.trim().split(/\s+/)){if(!word)continue;if(chunk&&chunk.length+word.length+1>260){out.push(chunk);chunk="";}chunk+=(chunk?" ":"")+word;}
  if(chunk)out.push(chunk);
 }
 return out;
}
async function infer(text){
 const groups=await phonemes(text),parts=[];
 for(const ids of groups)parts.push(await inferPhonemes(ids));
 return parts;
}
async function inferPhonemes(ids){
 const inf=modelConfig.inference;
 const feeds={
  input:new ort.Tensor("int64",BigInt64Array.from(ids,BigInt),[1,ids.length]),
  input_lengths:new ort.Tensor("int64",BigInt64Array.of(BigInt(ids.length)),[1]),
  scales:new ort.Tensor("float32",Float32Array.of(inf.noise_scale,(inf.length_scale||1)*1.20,inf.noise_w),[3])
 };
 if(session.inputNames.includes("sid"))feeds.sid=new ort.Tensor("int64",BigInt64Array.of(0n),[1]);
 const result=await session.run(feeds);
 const output=result.output||result[session.outputNames[0]];
 if(!output?.data?.length)throw Error("Audio neuronal vide");
 const pcm=new Float32Array(output.data);
 for(const t of Object.values(result))try{t.dispose?.();}catch{}
 for(const t of Object.values(feeds))try{t.dispose?.();}catch{}
 return pcm;
}
function wav(parts,sr){
 const gap=Math.round(sr*.30),count=parts.reduce((sum,p)=>sum+p.length,0)+gap*Math.max(0,parts.length-1);
 if(count<1||count>sr*600)throw Error("Durée audio invalide");
 const bytes=new ArrayBuffer(44+count*2),v=new DataView(bytes);
 const str=(i,s)=>{for(let j=0;j<s.length;j++)v.setUint8(i+j,s.charCodeAt(j));};
 str(0,"RIFF");v.setUint32(4,36+count*2,true);str(8,"WAVE");str(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,sr,true);v.setUint32(28,sr*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,"data");v.setUint32(40,count*2,true);
 // Uniform peak control across the response, avoiding hard clipping.
 let peak=0;for(const p of parts)for(const sample of p)if(Number.isFinite(sample))peak=Math.max(peak,Math.abs(sample));
 const gain=peak>0?Math.min(1.35,.93/peak):1;
 let pos=44;for(const [i,p] of parts.entries()){for(const s of p){const n=Number.isFinite(s)?Math.max(-1,Math.min(1,s*gain)):0;v.setInt16(pos,Math.round(n<0?n*32768:n*32767),true);pos+=2;}if(i<parts.length-1)pos+=gap*2;}return bytes;
}
async function synth(text,id){
 if(last?.text===text){const b=last.wav.slice(0);self.postMessage({type:"wav",id,wav:b},[b]);return;}
 await init();
 const chunks=passages(text),parts=[];
 if(!chunks.length)throw Error("Texte vocal vide");
 for(let i=0;i<chunks.length;i++){status("synthesizing",{id,index:i+1,total:chunks.length});parts.push(...await infer(chunks[i]));}
 const bytes=wav(parts,modelConfig.audio.sample_rate);last={text,wav:bytes.slice(0)};
 self.postMessage({type:"wav",id,wav:bytes},[bytes]);
}
self.onmessage=e=>{
 const m=e.data;if(m?.type==="warm"){
  init().then(()=>self.postMessage({type:"ready"})).catch(e=>self.postMessage({type:"init-error",message:String(e?.message||e).slice(0,160)}));return;
 }
 if(m?.type!=="synthesize"||typeof m.text!=="string"||!m.text.trim()||m.text.length>3000)return;
 chain=chain.catch(()=>{}).then(()=>synth(m.text,m.id)).catch(e=>self.postMessage({type:"error",id:m.id,message:String(e?.message||e).slice(0,160)}));
};