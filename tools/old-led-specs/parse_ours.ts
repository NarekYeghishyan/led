import { parseSpecs, kindOf } from './src/specs';
import { readFileSync, writeFileSync } from 'fs'; import { gunzipSync } from 'zlib';
const S=process.argv[2];
const P=gunzipSync(readFileSync(S+'/prod.gz')).toString('utf8').split('\n').filter(l=>l[0]==='{').map(l=>JSON.parse(l));
const out:any={}; const vals:any={};
for(const p of P){const s:any=parseSpecs(p.name);s._kind=kindOf(p.name);out[p.code]=s;for(const k in s){(vals[k]??={});vals[k][s[k]]=(vals[k][s[k]]||0)+1}}
writeFileSync(S+'/ours.json',JSON.stringify(out));
