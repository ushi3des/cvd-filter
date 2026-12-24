// SPDX-License-Identifier: GPL-2.0-or-later
// node tools/eval_axis.mjs -- 補正方式の数値評価(docs/DESIGN.md の表を再現する)
// 色覚モデル(Machado 2009, 重症度1.0)で見たとき、本来は違う色なのに区別できなくなる色の組(混同ペア)が、
// 補正でどれだけ区別できるようになるか(解消率 = 見え方の差 ΔE>=15)と、そのときの副作用を比べる。
//   色のずれ : 補正前後の色の差(Lab ΔE)の平均。小さいほど元の見た目に近い
//   明度ずれ : 補正前後のL*の差の平均。0なら明るさが変わらない(暗く潰れにくい)
//   範囲外   : 補正後にRGBの範囲を外れる色の割合(クリップ/圧縮が必要な量)
import {buildMatrix, mv, mm, decode, SIM, compressGamut, LUMA} from '../core/cvd-core.js';
const X=[[0.4124564,0.3575761,0.1804375],[0.2126729,0.7151522,0.0721750],[0.0193339,0.1191920,0.9503041]];
const W=[0.95047,1,1.08883], f=t=>t>216/24389?Math.cbrt(t):(24389/27*t+16)/116;
const lab=l=>{const [fx,fy,fz]=mv(X,l).map((v,i)=>f(v/W[i]));return [116*fy-16,500*(fx-fy),200*(fy-fz)];};
const dE=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const rng=s=>()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
const R=rng(42), N=1500, cols=Array.from({length:N},()=>[R(),R(),R()].map(decode));
const trueLab=cols.map(lab);
const tr=m=>m[0].map((_,j)=>m.map(r=>r[j]));
function topLeft(E){let v=[1,-0.4,0.1];for(let k=0;k<200;k++){v=mv(mm(E,tr(E)),v);const n=Math.hypot(...v);v=v.map(x=>x/n);}
  const i=v.reduce((b,x,k)=>Math.abs(x)>Math.abs(v[b])?k:b,0); return v[i]<0?v.map(x=>-x):v;}
const U={deutan:[0.0778,0.0778,-1],protan:[0.0778,0.0778,-1],tritan:[0.959,-0.285,0]};
for(const type of ['deutan','protan','tritan']){
  const simM=SIM[type], simLab=l=>lab(mv(simM,l)), sb=cols.map(simLab);
  const pairs=[];for(let i=0;i<N;i++)for(let j=i+1;j<N;j++)if(dE(trueLab[i],trueLab[j])>25&&dE(sb[i],sb[j])<8)pairs.push([i,j]);
  const E=[0,1,2].map(i=>[0,1,2].map(j=>(i===j?1:0)-simM[i][j]));
  const e0=topLeft(E), rowE=[0,1,2].map(j=>e0[0]*E[0][j]+e0[1]*E[1][j]+e0[2]*E[2][j]);
  console.log(`\n--- ${type}  混同ペア${pairs.length}  e0=${e0.map(x=>x.toFixed(3))}`);
  const ev=(name,fn)=>{const out=cols.map(l=>compressGamut(fn(l)).map(v=>Math.min(1,Math.max(0,v))));const sim=out.map(simLab);
    let sum=0,res=0;for(const [i,j] of pairs){const d=dE(sim[i],sim[j]);sum+=d;if(d>=15)res++;}
    let sh=0,dy=0;out.forEach((o,i)=>{const lo=lab(o);sh+=dE(lo,trueLab[i]);dy+=Math.abs(lo[0]-trueLab[i][0]);});
    let cl=0;cols.forEach(l=>{if(fn(l).some(v=>v<-1e-4||v>1+1e-4))cl++;});
    console.log(name.padEnd(26),'解消率',(100*res/pairs.length).toFixed(1).padStart(5)+'%','| 色のずれ',(sh/N).toFixed(1).padStart(5),'| 明度ずれ',(dy/N).toFixed(1).padStart(4),'| 範囲外',(100*cl/N).toFixed(0).padStart(3)+'%');};
  ev('補正なし',l=>l);
  const M0=buildMatrix({preset:type,strength:0.999,method:'fidaner'}); ev('Fidaner(従来方式 v1)',l=>mv(M0,l));
  for(const sgn of [1,-1])for(const g of [0.4,0.6])ev(`軸移し替え ${sgn>0?'+':'-'} g=${g}`,l=>{const t=rowE[0]*l[0]+rowE[1]*l[1]+rowE[2]*l[2];return l.map((x,i)=>x+sgn*g*U[type][i]*t);});
}
