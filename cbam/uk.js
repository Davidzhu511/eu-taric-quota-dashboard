(() => {
  'use strict';
  const el = key => document.getElementById('uk'+key);
  const put = (key,str) => {el(key).textContent=str};
  const val = i => el(i).valueAsNumber;
  const valid = (...xs) => xs.every(x=>Number.isFinite(x)&&x>=0);
  const money = n => n.toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});
  const quarter = date => Number(date.slice(0,4))*4+Math.floor((Number(date.slice(5,7))-1)/3);
  const key = q => Math.floor(q/4)+'Q'+(q%4+1);
  const start = q => Math.floor(q/4)+'-'+String(q%4*3+1).padStart(2,'0')+'-01';
  const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/London'}).format(new Date());
  el(0).value = today<'2027-01-01'?'2027-01-01':today;
  let data, stale;
  function show(){
    for(const id of ['Cost','Move','EU','Dates','Rates']) put(id,'');
    if(!data) return;
    if(!el(0).value) return put('Cost','请选择进口日期');
    const q=quarter(el(0).value);
    if(q<2027*4) return put('Cost','2027 年 1 月 1 日前英国 CBAM 尚未实施');
    const a=data.rates[key(q)], b=data.rates[key(q+1)];
    el(6).disabled=valid(b);
    for(const [i,r] of [a,b].entries()){
      const card=document.createElement('article');
      card.className='card';
      const title=document.createElement('strong');
      title.textContent=key(q+i)+(i?' · 下一季':' · 所选进口季');
      const price=document.createElement('h3');
      price.textContent=valid(r)?'£'+money(r)+' / tCO₂e'+(stale?' · 待复核':' · 正式'):'待核实或未公布';
      card.append(title,price);
      el('Rates').append(card);
    }
    put('Dates','适用起日 '+start(q)+' · 下一季开始 '+start(q+1)+' · 公布日期以 HMRC 为准');
    if(!valid(a)||stale) return put('Cost','请复核 HMRC 后测算，暂停跨季判断');
    const [w,e,d,n,f,t,p,x]=[3,4,5,6,7,8,9,10].map(val);
    if(!valid(w,e,d)||!w) return put('Cost','请填写正重量、非负排放和减免');
    const cost=r=>Math.max(0,e*r-d), c=cost(a);
    put('Cost','英国 £'+money(c)+'/吨 · £'+money(c*1000)+'/千吨 · 整批 £'+money(c*w));
    const next=b??n;
    if(!valid(next)) put('Move','下一季暂无可比税率，可输入假设值做敏感性分析。');
    else {
      const diff=cost(next)-c, gain=Math.abs(diff)-f;
      const decision=!diff?'两季相同':!valid(f)?'请填调整费用，含仓储、资金和物流':gain>1e-8?
        '可评估'+(diff>0?'从下季提前至本季':'延后至下季')+'，扣费后节省 £'+money(gain*w):'节省不足以覆盖调整费用';
      put('Move',(valid(b)?'正式税率比较':'自设情景，非预测')+' · 下季 £'+money(cost(next))+'/吨 · 下季减本季 £'+money(diff)+'/吨，£'+money(diff*1000)+'/千吨 · '+decision);
    }
    put('EU',valid(t,p,x)&&x>0?'英国 €'+money(c*x)+'/吨 · 欧盟 €'+money(t*p)+'/吨，整批 €'+money(t*p*w)+' · 英国减欧盟 €'+money(c*x-t*p)+'/吨，整批 €'+money((c*x-t*p)*w):'填写欧盟净需证量、证价与汇率后，显示英欧成本差。');
  }
  async function get(path){
    const res=await fetch('data/'+path+'.json',{cache:'no-store'});
    if(!res.ok) throw Error();
    return res.json();
  }
  async function load(){
    get('uk_research').then(r=>put('Note',r.meta.public_data_date+' · '+r.summary)).catch(()=>put('Note','研究暂不可用'));
    try{
      data=await get('history/uk_rates');
      stale=data.status!=='ok'||!data.verified||Date.parse(today)-Date.parse(data.verified)>2*86400000;
      put('Status',(today<'2027-01-01'?'尚未实施 · 预览 2027 Q1':'英国今日 '+key(quarter(today)))+' · 最近核实 '+data.verified+(stale?' · 来源待复核':''));
      el('History').replaceChildren();
      for(const [k,r] of Object.entries(data.rates).sort()){
        const row=document.createElement('p'), prev=data.rates[key(Number(k.slice(0,4))*4+Number(k.at(-1))-2)];
        const bar=document.createElement('meter');
        bar.max=Math.max(1,...Object.values(data.rates));bar.value=r;
        row.append(bar,' '+k+' £'+money(r)+(prev?' · 环比 '+money(100*(r/prev-1))+'%':' · 暂无环比'));
        el('History').append(row);
      }
      el('History').append('观察记录 '+data.revisions.map(r=>r.observed+' '+r.quarter+' £'+money(r.rate)).join(' / '));
      show();
    }catch{data=null;show();put('Status','英国数据读取失败，请核对 HMRC')}
  }
  document.getElementById('uk').addEventListener('input',show);
  document.getElementById('refreshBtn').addEventListener('click',load);
  load();
})();
