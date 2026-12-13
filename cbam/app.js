'use strict';
// Only Actions scores the market. The browser checks the evidence and local constraints.
const START = '2027-02-01';
const finite = value => typeof value === 'number' && Number.isFinite(value);
const positive = value => finite(value) && value > 0;
const qty = v => Number.isSafeInteger(v) && v >= 0;
const num = v => finite(v) ? v.toLocaleString('en-US', {maximumFractionDigits:4}) : '—';
const euro = v => finite(v) ? '€' + v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—';
const score = v => finite(v) ? v.toFixed(1) : '—';
const pct = v => finite(v) ? num(Number((v*100).toFixed(2)))+'%' : '—';
const dayOf = time => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin'}).format(time);
const dayOK = s => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
const shift = (s,n) => new Date(Date.parse(s)+n*86400000).toISOString().slice(0,10);
const kinds = {official:'欧委会官方价',complete_estimate:'完整周估值',partial_estimate:'周内估值',no_auctions_estimate:'无拍卖周沿用估值'};

// Calendar dates on the Commission table carry no timezone. Never convert local midnight to UTC.
function dateLabel(date) {
  if (dayOK(date)) return date;
  const match=/^(\d{1,2}) ([A-Za-z]+) (20\d{2})$/.exec(date||'');
  if (!match) return date||'待公布';
  const month='jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(match[2].slice(0,3).toLowerCase())+1;
  const day=match[3]+'-'+String(month).padStart(2,'0')+'-'+match[1].padStart(2,'0');
  return dayOK(day)?day:'待核实';
}

function auctionLag(data, now) {
  const utc = now.toISOString();
  const due = shift(utc.slice(0,10),utc.slice(11,16) < '17:30' ? -1 : 0);
  const old = data.meta?.auctions_due_through;
  if (!dayOK(old) || old>due || Date.parse(due)-Date.parse(old)>31*86400000) return true;
  const done = new Set([...(data.auctions||[]).map(row=>row.date), ...(data.cancelled_dates||[])]);
  for (let d=shift(old,1); d<=due; d=shift(d,1)) {
    if ([0,6].includes(new Date(d).getUTCDay())) continue;
    const planned = data.auction_calendars?.[d.slice(0,4)]?.days?.[d];
    if (!finite(planned) || (planned>0 && !done.has(d))) return true;
  }
  return false;
}

function viewOf(data, now=new Date()) {
  const today=dayOf(now);
  const regular=data.procurement_window?.as_of===today;
  const morning=!regular && data.morning_window?.as_of===today;
  const w=regular ? data.procurement_window : morning ? data.morning_window : null;
  const simulation=today<START;
  const checked=new Date(data.meta?.checked_at);
  const snapshot=Number.isFinite(checked.valueOf()) && checked<=now ? dayOf(checked) : null;
  const lag=auctionLag(data,now);
  const result={today,morning,simulation,lag,ready:false,w:null,status:'没有今天的窗口。仅列出可核实的历史资料。'};
  if (!w) return result;
  if (!snapshot || (morning ? (w.evidence_as_of!==snapshot || snapshot>=today) : snapshot!==today) ||
      w.mode!==(simulation?'simulation':'live')) return {...result,status:'窗口日期或来源时间不一致，请刷新核验。'};
  if (lag) return {...result,status:'缺少应有的拍卖结果或日历，暂停比较。'};
  const cur=w.current, next=w.next;
  const validQuote=q=>positive(q?.price) && dayOK(q?.formation_week) && Object.hasOwn(kinds,q.kind);
  const inForce=q=>validQuote(q) && q.kind==='official' && dayOK(q.published) && q.published<=snapshot &&
      dayOK(q.valid_from) && dayOK(q.valid_to) && q.valid_from<=today && q.valid_to>=today;
  if (!validQuote(cur)) return {...result,status:'等待本期价及有效期证据。'};
  if (today>='2027-01-01' || cur.kind==='official') {
    const active=(data.official_weekly_prices||[]).filter(inForce);
    if (!inForce(cur) || active.length!==1 || !['price','formation_week','published','valid_from','valid_to'].every(k=>active[0][k]===cur[k])) {
      return {...result,status:'缺少唯一且有效的官方本期价。'};
    }
  }
  const adjacent=validQuote(next) && next.formation_week===shift(cur.formation_week,7);
  const spread=adjacent?Math.round((next.price-cur.price)*100)/100:null;
  const supported=next?.kind==='official' ||
      (next?.kind==='partial_estimate' && next.auctions>=3 && positive(next.planned_volume) && next.volume*3>=next.planned_volume*2) ||
      (next?.kind==='complete_estimate' && positive(next.auctions) && positive(next.volume)) ||
      (next?.kind==='no_auctions_estimate' && dayOK(next.reference_week) && next.reference_week<next.formation_week);
  const nextOK=adjacent && supported && spread===w.spread && Math.round(spread*1000)===w.impact_per_1000 &&
      w.threshold===Math.round(Math.max(2,cur.price*.02)*10000)/10000 && (next.kind!=='official' || (dayOK(next.published) && next.published<=snapshot &&
        dayOK(next.valid_from) && dayOK(next.valid_to) && next.valid_from===w.next_effective_from && next.valid_from>cur.valid_to && next.valid_from<=next.valid_to &&
        (data.official_weekly_prices||[]).some(row=>['price','formation_week','published','valid_from','valid_to'].every(k=>row[k]===next[k]))));
  result.w=nextOK ? w : {...w,next:null,spread:null,impact_per_1000:null,spread_points:null,score:null,direction:null};
  const sourceOK=data.meta?.status==='ok' && !data.meta?.errors?.length && w.official_source_verified===true &&
      (next?.kind==='official' || w.market_source_verified===true);
  result.ready=!simulation && regular && nextOK && w.actionable===true && sourceOK &&
      dayOK(w.next_effective_from) && w.next_effective_from>cur.valid_to;
  result.status=simulation?'开售前模拟':morning?'晨间预计算，待当日复核':result.ready?'可比较，办理前核对到账':'证据不足，暂不办理';
  return result;
}

function signals(w) {
  const comparable=finite(w?.spread) && positive(w?.threshold);
  const history=w?.history_weeks===26 && finite(w.percentile) && w.percentile>=0 && w.percentile<=1;
  const total=comparable && history && finite(w.score) && finite(w.spread_points) && finite(w.history_points);
  return {spread:comparable ? Math.abs(w.spread)>=w.threshold : null,
    score:total ? w.score>=65 : null, low:history ? w.percentile<=.2 : null};
}

function priceReason(w) {
  const s=signals(w);
  if (s.spread==null) return ['等待相邻窗口',s.low?'本期在半年低位，可复核需求，但缺少下期价格。':'相邻报价不全，价差和总分留空。'];
  const who=w.spread>0?'本期':w.spread<0?'下期':null;
  const lead=who ? who+'每张低 '+euro(Math.abs(w.spread))+'。' : '两期价格相同。';
  const review=[s.spread?'价差达标':'',s.score?'总分达 65':'',s.low?'进入近半年最低 20%':''].filter(Boolean);
  if (review.length) {
    const title=w.spread>0?'复核能否提前':s.spread && w.spread<0?'复核能否延后':'复核需求，暂不提前';
    return [title,lead+review.join('、')+'。'+(w.spread<=0?'本期没有提前购买的价格优势。':'还要扣除提前付款等增量成本。')];
  }
  return ['保持原计划',lead+'离价差门槛还差 '+euro(w.threshold-Math.abs(w.spread))+'/张。'+(s.score===null?'总分资料不全。':'总分和历史低价均未触发。')];
}

function checkpoint(year,quarter,cross) {
  if (!Number.isInteger(year) || year<2027 || ![1,2,3,4].includes(quarter)) return null;
  if (cross!=='confirmed' && (![1,2,3,4].includes(cross) || quarter<=cross)) return null;
  return year+['','-03-31','-06-30','-09-30','-12-31'][quarter];
}

// No derived company transactions, auto-rounding, or statutory calculations from raw steel tonnage.
function decision(v,l) {
  const w=v.w, fixed=l.scope==='fixed', quarter=l.scope==='quarter';
  const due=fixed?'2027-09-30':quarter?checkpoint(l.year,l.quarter,l.cross):l.scope==='annual'&&l.year>=2027?(l.year+1)+'-09-30':null;
  const verified=!!(due && l.verified && qty(l.target) && qty(l.held) &&
      (fixed || l.year<=Math.max(2027,Number(v.today.slice(0,4)))) &&
      (!quarter || (['default','prior'].includes(l.method) && (l.basis==null || (finite(l.basis) && l.basis>=0 && l.target>=l.basis*.5)))));
  const gap=verified?Math.max(0,l.target-l.held):null;
  const result={gap,due,gross:null,net:null};
  const answer=(label,reason,code)=>({...result,label,reason,code});
  const pre=v.simulation?'开售前模拟，暂不下单。':'';
  if (!verified) return answer('先核实履约台账',pre+'核对适用年度、截止日、应持或应交张数及可计入余额。未知缺口不按零处理。','unknown');
  if (gap>0) {
    const late=due<v.today, today=due===v.today;
    return answer((late?'已过检查日，立即核对':v.simulation?'准备补足资金':today?'今日到期，立即核对':'优先落实履约')+' · '+num(gap)+' 张',
      pre+(late?'请立即向主管机关确认补救措施。':'合规与财务按 '+due+' 截止日倒排付款和入账，不能因低分推迟。')+
      (fixed?'2026 年按进口季度固定价。':''),'gap');
  }
  if (fixed) return answer('按进口季度固定价管理','核实余额已覆盖所填目标。2026 年度申报、交证须于 2027-09-30 前完成，改变购买周不会改变单价。','fixed');
  if (due<v.today || l.year!==Number(v.today.slice(0,4))) return answer('仅核对该年度台账','选择当年适用且未过期的检查日后再判断周价。','period');
  if (v.simulation || !v.ready || !w || !l.timing || !dayOK(l.cutoff) || l.cutoff<v.today ||
      l.cutoff>w.current.valid_to || l.cutoff>due || w.next_effective_from>due) {
    return answer('暂停择时办理',pre+'须有当日有效官方价、相邻窗口及核实的本期最晚付款日，并确认两期都能在履约期限内到账。','blocked');
  }
  if (!qty(l.flex)) return answer('先核实可调张数','数量未确认，暂不调整采购节奏。','unknown');
  if (l.flex===0) return answer('不增加购证','已确认没有可调需求。','none');
  if (!finite(l.cost) || l.cost<0) return answer('先核实增量成本','计入资金占用和两种安排的费用差，无增量成本时明确填 0。','cost');
  const s=signals(w);
  const earlier=w.spread>0 && (s.spread || s.score || s.low);
  const later=w.spread<0 && s.spread;
  if (!earlier && !later) return answer('维持原计划',priceReason(w)[1],'hold');
  const edge=Math.abs(w.spread)-l.cost;
  result.gross=w.spread*l.flex;
  result.net=edge*l.flex;
  if (edge<=1e-8) return answer('维持原计划','每张价格优势不足以覆盖这次调整的增量成本。','hold');
  const estimated=w.next.kind!=='official';
  const label=earlier?'提前':'延后';
  return answer((estimated?'仅评估':'可考虑')+label+' '+num(l.flex)+' 张',
    '采购和财务在 '+l.cutoff+' 平台截止前复核。'+(estimated?'下期是估值，价差可能变化，不能锁定。':'两期均有官方价，办理前复核付款状态。')+'仅涉及可调需求。',estimated?'estimate':earlier?'advance':'defer');
}

function quarterQuotes(data) {
  const rows=data.official_cbam_prices;
  const byQ=new Map((rows||[]).filter(x=>x.year===2026).map(x=>[x.quarter,x]));
  return [1,2,3,4].map(q=>{
    const row=byQ.get(q);
    const est=data.auction_analytics?.quarterly?.find(x=>x.year===2026 && x.quarter===q);
    const official=positive(row?.price);
    const validEst=data.procurement_window?.market_source_verified===true && positive(est?.price) && positive(est.volume) && positive(est.auctions);
    return {official,price:official?row.price:validEst?est.price:null,published:row?.publication_date,est};
  });
}
function cashPerTonne(price,net) {
  return positive(price) && finite(net) && net>=0 ? price*net : null;
}
const retainedFactor=year=>[.95,.90,.775,.515,.39,.265,.14,0][year-2027];
function forward(year,price,embedded,benchmark) {
  const factor=retainedFactor(year);
  if (!finite(factor) || !positive(price) || ![embedded,benchmark].every(x=>finite(x) && x>=0)) return null;
  const net=Math.max(0,embedded-benchmark*factor);
  return {factor,net,cost:price*net};
}
if (typeof module!=='undefined') module.exports={dateLabel,auctionLag,viewOf,signals,priceReason,checkpoint,decision,quarterQuotes,cashPerTonne,forward};


if (typeof document !== 'undefined') {
  const $=id=>document.getElementById(id);
  const show=(id,value)=>{$(id).textContent=value};
  const all=selector=>Array.from(document.querySelectorAll(selector));
  const make=(tag,text,cls)=>{
    const el=document.createElement(tag);
    if (text!=null) el.textContent=text;
    if (cls) el.className=cls;
    return el;
  };
  function addLink(parent,url,label) {
    try {
      const parsed=new URL(url);
      if (parsed.protocol!=='https:') return;
      const a=make('a',label || parsed.hostname);
      a.href=parsed.href; a.target='_blank'; a.rel='noopener noreferrer';
      parent.append(a);
    } catch { /* Leave unpublished references unlinked. */ }
  }
  const input=id=>{
    const field=$(id);
    return field.value!=='' && field.validity.valid && finite(field.valueAsNumber)?field.valueAsNumber:null;
  };
  const timeLabel=stamp=>stamp && Number.isFinite(Date.parse(stamp))?new Date(stamp).toLocaleString('zh-CN',{timeZone:'Europe/Berlin',hour12:false}):'待核实';
  let data={},v={today:dayOf(new Date()),simulation:dayOf(new Date())<START},rows=[],q=3,quota=[],pairs=[],lastSlot=null;
  const has=x=>x!==null && x!==undefined;
  const deltaText=x=>x>0?'多 '+euro(x):x<0?'少 '+euro(-x):'相同';
  function auctionSensitivity(){
    const field=input('finalAuction');
    show('last',euro(field));
    if (!lastSlot || !finite(field)) return;
    const {value,total,left}=lastSlot;
    show('sensiOut','若足量成交，该场占本季成交量约 '+pct(left/(total+left))+'，本季估值约为 '+euro((value+left*field)/(total+left))+'/张。仅为假设，未改变上方估值。');
  }
  function showQuarter(){
    const row=rows[q] || {}, p=row.price, units=input('intensity')/100;
    all('[data-q]').forEach((el,i)=>{
      const x=rows[i]||{};
      el.setAttribute('aria-pressed',String(i===q));
      el.classList.toggle('estimate',!x.official && positive(x.price));
      el.querySelector('b').textContent=euro(x.price);
      el.querySelector('span').textContent=x.official?'官方价':positive(x.price)?'预算估值':'待核实';
    });
    const officialDate=dateLabel(row.published);
    const message=row.official ? '欧委会公布日 '+officialDate+'。购买周不改变该季度单价。' :
        (positive(p)?'截至 '+data.meta.data_date+' 的 '+row.est.auctions+' 场成功拍卖，按量加权。':'暂无可核实估值。')+
        (dayOK(officialDate)?(officialDate<v.today?'原计划公布日已过，请复核官方价。':'欧委会计划 '+officialDate+' 公布。'):'等候欧委会正式公布。');
    show('qnote',message);
    const base=rows[0]?.official?rows[0].price:null;
    show('example2026Price',positive(base)?'1,000 × '+euro(base)+' = ':'一季度官方价待核实');
    show('example2026Cost',positive(base)?euro(1000*base):'');
    show('quantity',units.toFixed(2)+' 张/吨');
    $('intensity').setAttribute('aria-valuetext',units.toFixed(2)+' 张/吨');
    show('qflag',row.official?'假设用量 × 官方单价':positive(p)?'假设用量 × 预算估值':'待核实价格');
    $('qflag').className=row.official?'tag':'tag gold';
    const cost=cashPerTonne(p,units);
    show('unit',euro(cost));
    show('unitEq',positive(p)?units.toFixed(2)+' 张/吨 × '+euro(p)+'/张 ≈ '+euro(cost)+'/吨':'缺少价格，暂不估算。');
    show('sensitivity',positive(p)?'每吨多需 0.10 张，成本约多 '+euro(p/10)+'/吨。':'请核对排放和正式价格。');
    const prior=rows[q-1];
    show('delta',prior?.official && positive(p)?'同样用量比上季'+deltaText((p-prior.price)*units)+(units && p!==prior.price?'/吨。':'。'):'');
    const dates=Object.entries(data.auction_calendars?.['2026']?.days||{}).filter(([d,vol])=>Math.ceil(Number(d.slice(5,7))/3)===q+1 && vol>0);
    const auctions=(data.auctions||[]).filter(a=>a.date.startsWith('2026-') && Math.ceil(Number(a.date.slice(5,7))/3)===q+1);
    const done=new Set([...auctions.map(a=>a.date),...(data.cancelled_dates||[])]);
    const remaining=dates.filter(([d])=>!done.has(d));
    const total=auctions.reduce((sum,a)=>sum+a.volume,0);
    const value=auctions.reduce((sum,a)=>sum+a.price*a.volume,0);
    lastSlot=null;
    if (positive(p) && !row.official && remaining.length===1 && !v.lag &&
        remaining[0][0]>=v.today && total===row.est.volume && total>0) {
      lastSlot={date:remaining[0][0],left:remaining[0][1],value,total};
    }
    $('lastBox').hidden=!lastSlot;
    show('qEvidence',row.official?'本季度采用欧委会正式公布值。':(positive(p)?'已成交 '+num(total)+' 份，取消场次不计入。':'')+
      (lastSlot?'剩余计划场次 '+lastSlot.date+'，计划 '+num(lastSlot.left)+' 份。可拖动下方滑块看末场影响。':'季度估值仅供预算，结算须使用官方价。'));
    auctionSensitivity();
    quote();
  }
  function describe(row){
    if (!row) return '待核实';
    const parts=[kinds[row.kind], '形成周 '+row.formation_week];
    if (row.published) parts.push('公布 '+row.published);
    if (row.valid_from) parts.push('适用 '+row.valid_from+' 至 '+row.valid_to);
    if (row.auctions) parts.push(row.auctions+' 场，成交 '+num(row.volume)+(row.planned_volume?' / 计划 '+num(row.planned_volume):'')+' 份');
    if (row.reference_week) parts.push('参考 '+row.reference_week);
    return parts.join('，');
  }
  function flag(id,on,off='未达到'){
    show(id,on==null?'待核实':on?'达标复核':off);
    $(id).className=on?'state':'state gray';
  }
  function scoreLines(w) {
    const s=signals(w),h=s.low!=null;
    const lower=w?.history_lower, equal=w?.history_equal;
    const hist=h && qty(lower) && qty(equal);
    const raw=s.spread===null?null:30+30*w.spread/w.threshold;
    const spreadEq=raw==null?'价差分待相邻报价':'价差分　30 + 30 × ('+w.spread+' ÷ '+w.threshold+')'+
      (raw>60?'，封顶 ':raw<0?'，最低 ':' ≈ ')+score(w.spread_points);
    const historyEq=!h?'历史分待满 26 个完整周':'历史分　40 × (1 − '+(hist?(lower+equal/2)+'/26':pct(w.percentile))+') ≈ '+score(w.history_points);
    const text=hist?'此前 26 周中有 '+lower+' 周价格更低'+(equal?'，'+equal+' 周同价':'')+'。':'已核实 '+num(w?.history_weeks)+' / 26 周。';
    return [spreadEq,historyEq,text];
  }
  function renderMarket(){
    const w=v.w,s=signals(w);
    show('mode',v.simulation?'开售前模拟':v.morning?'晨间预计算':v.ready?'当日窗口':'待核实');
    $('mode').className=v.ready?'tag':'tag gold';
    show('evidence',!w?v.status:(v.morning?'晨间预计算，原始证据 '+w.evidence_as_of+'。':'')+
      (v.simulation?'演练 2027 年当年义务。两期价格不适用于 2026 年进口。':'当年进口义务 · '+(v.ready?'办理前核对平台到账时间。':v.status)));
    for (const [k,r] of [['p',w?.current],['n',w?.next]]) {
      show(k,euro(r?.price));show(k+'w',r?kinds[r.kind]:'待核实');
    }
    const who=w?.spread>0?'本期':w?.spread<0?'下期':null;
    show('cheaper',who?who+'每 1,000 张少':'每 1,000 张差额');
    show('impact',finite(w?.impact_per_1000)?'€'+num(Math.abs(w.impact_per_1000)):'—');
    show('spread',who?'每张少 '+euro(Math.abs(w.spread)):w?.spread===0?'两期相同':'暂无价差');
    const [label,reason]=priceReason(w);
    show('headline',w?label:'暂不比较'); show('why',w?reason:v.status);
    $('call').className='call'+(Object.values(s).some(Boolean)?' alert':'');
    show('total',score(s.score==null?null:w.score));
    show('sp',score(s.spread==null?null:w.spread_points));show('hp',score(s.low==null?null:w.history_points));
    $('b1').style.width=(s.spread==null?0:w.spread_points)+'%';
    $('b2').style.width=(s.low==null?0:w.history_points)+'%';
    const threshold=positive(w?.threshold)?'€'+num(w.threshold):'—';
    show('spreadCheck',(s.spread==null?'—':euro(Math.abs(w.spread)))+' / 门槛 '+threshold);
    show('scoreCheck',$('total').textContent+' 分 / 门槛 65 分');
    show('pctCheck',(s.low==null?'—':'第 '+num(Number((100*w.percentile).toFixed(2)))+' 百分位')+' / 最低 20%');
    flag('sprTag',s.spread);flag('scTag',s.score);flag('pctTag',s.low,'未进入');
    scoreLines(w).forEach((line,i)=>show(['spreadEq','historyEq','histText'][i],line));
    const recent=data.auction_analytics?.latest;
    show('proof','本期 · '+describe(w?.current)+'。下期 · '+describe(w?.next)+'。');
    show('latest',recent && dayOK(recent.date) && positive(recent.price)?
      '最近单场 EEX 拍卖　'+recent.date+'　'+euro(recent.price)+'，成交 '+num(recent.volume)+' 份。单场清算价与周度加权价分开。':'');
    show('switchDate',w?.current?.valid_to?'本期最后适用日 '+w.current.valid_to+'，下次换价日 '+(w.next_effective_from||'待确认')+'。适用日无法代替平台付款截止时刻。':'无已核实的本期办理期限。');
  }


  function ledger(){
    const scope=$('scope').value,seasonal=scope==='quarter',weekly=seasonal||scope==='annual';
    const cross=$('cross').value==='confirmed'?'confirmed':Number($('cross').value);
    const l={scope,year:Number($('year').value),quarter:Number($('quarter').value),cross,
      method:$('method').value,basis:input('basis'),target:input('requiredQty'),held:input('heldQty'),
      verified:$('verified').checked,timing:$('timing').checked,cutoff:$('cutoff').value,flex:input('flexQty'),cost:input('cost')};
    const d=decision(v,l);
    $('yearField').hidden=!weekly;
    all('.seasonal').forEach(el=>el.hidden=!seasonal);
    all('.weeklyOnly').forEach(el=>el.hidden=!weekly);
    show('targetLabel',seasonal?'已核实季末最低应持（张）':'已核实年度应交（张）');
    let due=d.due?'本次截止日 '+d.due+'。':'请确认义务与适用时点。';
    if (seasonal) {
      if (!d.due) due=cross===4?'第四季度首次超限涉及跨年，须核对登记系统和主管机关。':cross?'尚未到超限季度的下一季末，暂不判断缺口。':'未确认超限季度或适用性，暂不判断缺口。';
      else {
        due+='累计期从 '+l.year+'-01-01 起。';
        if (has(l.basis)){
          due+=num(l.basis)+' × 50% = '+num(l.basis/2)+' 张（数学下限，按登记系统确认整张数）。';
          if (has(l.target) && l.target<l.basis/2) due+='所填应持低于下限，暂停计算。';
        }
        if (!l.method) due+='须选择已核实的计算方法。';
      }
    }
    show('dueText',due);
    show('ledgerTitle',d.gap==null?'缺口待核实':(v.simulation?'开售前模拟 · ':'')+'缺口 '+num(d.gap)+' 张 = max(0，'+num(l.target)+' − '+num(l.held)+')');
    show('ledgerText',d.label+'。'+d.reason);
    show('flexImpact',has(d.net)?(d.gross>0?'本期':'下期')+'少付 '+euro(Math.abs(d.gross))+'。扣除增量成本 '+euro(l.cost*l.flex)+' 后，'+
      (v.w.next.kind==='official'?'按已公布价格':'估值情景')+(d.net>=0?'净少付 ':'净多付 ')+euro(Math.abs(d.net))+'。':
      (d.gap>0?'缺口单独处理，不计入可调金额。':'未核实的张数、价格或费用不计算企业金额。'));
    const chosen=d.code!=='unknown'||!!scope;
    let title=d.label,reason=d.reason;
    if (!chosen && v.simulation) {
      title='财务核对进口成本，采购暂不购证';
      const fixed=rows[3];
      const q4=fixed?.official?'2026 年按进口季度固定价，核对全年应交张数和资金。':
        positive(fixed?.price)?'四季度预算参考 '+euro(fixed.price)+'/张，等候官方定价。':'请核对季度单价和排放资料。';
      reason=q4+'换周不会降低 2026 年进口单价。企业缺口待核实。';
    } else if (!chosen) reason='合规先确认本次检查日和可计入余额。'+(v.w?priceReason(v.w)[1]:v.status);
    if (!v.w && !reason.includes(v.status)) reason+=' '+v.status;
    show('action',title);show('reason',reason);
    show('status',v.today+'　·　'+(v.simulation?'开售前模拟':v.status));
    document.querySelector('.hero').classList.toggle('warn',d.code==='gap');
    $('milestones').replaceChildren();
    function line(label,value){
      const el=make('div',null,'row');el.append(make('span',label),make('b',value));$('milestones').append(el);
    }
    if(v.simulation){
      if (q===3 && lastSlot) line('末场拍卖后复核',lastSlot.date);
      if(!rows[3]?.official) line('四季度计划公布',dateLabel(rows[3]?.published));
      line('证书开始销售',START);
    }else{
      line('本期最后适用日',v.w?.current?.valid_to||'待核实');
      line('下一次换价日',v.w?.next_effective_from||'待核实');
      line('办理截止',l.timing && v.ready && has(d.net)?l.cutoff+' · 以已核时刻为准':'须核对到账时刻');
    }
    if (d.due) line('所选义务截止日',d.due);
    else if(v.today<='2027-09-30')line('2026 年首次申报、交证截止','2027-09-30');
  }
  function resetChecks() {
    $('verified').checked=false;
    $('timing').checked=false;
  }
  function resetAmounts(){
    for(const id of ['basis','requiredQty','heldQty','flexQty','cost','cutoff'])$(id).value='';
    resetChecks();
  }
  function setupProducts(){
    for (let i=0;i<2;i++){
      const label=['A','B'][i];
      const tr=make('tr');tr.append(make('td',label));
      for (const [k,name] of ['CN 编码','生产路线','实测口径净张/吨','默认口径净张/吨'].entries()){
        const el=make(k===1?'select':'input');el.id='product'+i+k;el.setAttribute('aria-label',label+' '+name);
        if(k===1)['待核实','高炉转炉','电炉','直接还原','其他'].forEach(x=>el.add(new Option(x,x)));
        else if(k===0){el.placeholder='8 位';el.maxLength=8;el.inputMode='numeric';el.pattern='[0-9]{8}'}
        else {el.type='number';el.min='0';el.step='any'}
        const cell=make('td');cell.append(el);tr.append(cell);
      }
      for(let j=0;j<3;j++){const cell=make('td','—');cell.id='result'+i+j;tr.append(cell)}
      $('products').append(tr);
    }
  }
  function quote(){
    const from=$('quoteSource').value;
    $('customPrice').disabled=from!=='custom';
    const current=v.w?.current;
    const price=from==='quarter'?rows[q]?.price:from==='custom'?input('customPrice'):
      !v.simulation && !v.morning && current?.kind==='official' && v.w?.official_source_verified?current.price:null;
    const label=from==='custom'?'自设假设':from==='now'?'当日官方周价':'2026 年第 '+(q+1)+' 季度'+(rows[q]?.official?'官方价':'估值');
    show('quotePrice',label+' · '+(positive(price)?euro(price)+'/张':'待核实')+'。适用范围及输入由使用人核对。');
    const costs=[];
    for (let i=0;i<2;i++){
      const a=cashPerTonne(price,input('product'+i+'2')),b=cashPerTonne(price,input('product'+i+'3'));
      costs.push(a,b);
      [a,b,has(a)&&has(b)?b-a:null].forEach((value,k)=>show('result'+i+k,euro(value)));
    }
    const declared=input('customs'),percent=input('duty'),other=input('other'),carbon=costs[$('scenario').selectedIndex];
    const complete=positive(declared) && [percent,other,carbon].every(finite);
    show('landed',complete?'每吨预算 '+euro(declared+declared*percent/100+carbon+other)+' = 完税价 '+euro(declared)+' + 配额关税 '+euro(declared*percent/100)+' + 证书 '+euro(carbon)+' + 其他 '+euro(other):'请完整填写完税价、税率、证书需求和其他费用。空白不按零计。');
    const reports=quota.filter(row=>row.category===$('category').value && row.status==='historical_allocation' && finite(row.weighted_duty_pct) && row.evidence?.length);
    show('quotaRef',reports.length?'中国适用池的开季历史证据 · '+reports.map(row=>row.code+' '+row.origin+'（申报 '+row.declaration_date+'）加权配额关税 '+num(row.weighted_duty_pct)+'%').join('，'):'此组暂无可核实的开季分配比例。');
    $('forecast').replaceChildren();
    for(let year=2027;year<=2034;year++){
      const z=forward(year,input('fp'),input('emission'),input('benchmark'));
      const tr=make('tr');
      for(const field of [year,pct(retainedFactor(year)),num(z?.net),euro(z?.cost)])tr.append(make('td',field));
      $('forecast').append(tr);
    }
  }
  function replayCase(){
    const x=pairs[Number($('case').value)];
    show('caseText',x?x.current.formation_week+' 至 '+x.next.formation_week+' 两个形成周 · '+euro(x.current.price)+' → '+euro(x.next.price)+'。'+priceReason(x)[1]+' '+scoreLines(x).join('。')+' 总分 '+score(x.score)+'。':'等待足够的完整拍卖周。');
    all('[data-case]').forEach(btn=>btn.closest('tr').classList.toggle('active',btn.dataset.case===$('case').value));
  }
  function renderReplay(){
    pairs=(data.auction_analytics?.replay||[]).filter(x=>x.mode==='simulation' && signals(x).score!=null).reverse();
    const cheaper=pairs.filter(x=>x.direction==='current_cheaper');
    const missed=cheaper.filter(x=>x.score<65);
    show('replayText',pairs.length?'共 '+pairs.length+' 组相邻完整周。本期便宜且达到价差门槛的 '+cheaper.length+' 组中，有 '+missed.length+' 组不足 65 分。下表列出任一条件达标的案例。':'暂无足够的完整周回放。');
    $('case').replaceChildren();$('replay').replaceChildren();
    pairs.forEach((w,i)=>{
      const s=signals(w);
      $('case').add(new Option(w.current.formation_week+' → '+w.next.formation_week,String(i)));
      if(!Object.values(s).some(Boolean)) return;
      const tr=make('tr'),bt=make('button','看拆分'),cell=make('td');
      const reasons=[s.spread?'价差':'',s.score?'总分':'',s.low?'低价':''].filter(Boolean).join(' + ');
      const less=w.spread>0?'本期少 ':w.spread<0?'下期少 ':'同价 ';
      [w.current.formation_week,euro(w.current.price)+' → '+euro(w.next.price),less+euro(Math.abs(w.impact_per_1000)),score(w.score),reasons].forEach(x=>tr.append(make('td',x)));
      bt.dataset.case=i;bt.addEventListener('click',()=>{$('case').value=String(i);replayCase();$('caseText').scrollIntoView({block:'nearest'})});
      cell.append(bt);tr.append(cell);$('replay').append(tr);
    });
    replayCase();
  }


  function renderChart(){
    const points=(data.auction_analytics?.weekly||[]).filter(x=>x.complete && positive(x.price) && dayOK(x.week_start)).slice(-52);
    const chart=$('weeklyChart');chart.replaceChildren();
    if(points.length<2){chart.textContent='暂无足够的完整周数据。';return}
    const prices=points.map(x=>x.price);
    const bottom=Math.floor(Math.min(...prices))-1,top=Math.ceil(Math.max(...prices))+1;
    const px=i=>60+860*i/(prices.length-1),py=p=>18+158*(top-p)/(top-bottom);
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 960 213');
    function element(tag,attrs,label){
      const e=document.createElementNS(svg.namespaceURI,tag);
      for (const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
      if(label)e.textContent=label;
      svg.append(e);return e;
    }
    for(let i=0;i<5;i++){
      const p=bottom+(top-bottom)*i/4;
      element('line',{x1:60,x2:920,y1:py(p),y2:py(p)});
      element('text',{x:0,y:py(p)+4},euro(p));
    }
    const path=points.map((r,i)=>(i && shift(points[i-1].week_start,7)===r.week_start?'L':'M')+px(i)+','+py(r.price)).join(' ');
    element('path',{d:path});
    points.forEach((r,i)=>{
      const dot=element('circle',{cx:px(i),cy:py(r.price),r:3,fill:'#006552'});
      const title=document.createElementNS(svg.namespaceURI,'title');title.textContent=r.week_start+' · '+euro(r.price);dot.append(title);
    });
    [0,Math.floor((points.length-1)/2),points.length-1].filter((i,n,arr)=>arr.indexOf(i)===n).forEach(i=>
      element('text',{x:px(i),y:203,'text-anchor':'middle'},points[i].week_start));
    chart.append(svg);
    show('supplyCards',Object.entries(data.auction_supply||{}).map(([year,r])=>year+' 年计划总量 '+num(r.total)+' 份（共同平台 '+num(r.cap_common)+'，德国 '+num(r.germany)+'，波兰 '+num(r.poland)+'，北爱尔兰 '+num(r.northern_ireland)+'）').join('。'));
  }
  function noteBody(root,n){
    root.append(make('p',n.summary));
    const ul=make('ul');
    for (const line of n.bullets||[])ul.append(make('li',line));
    root.append(ul);
    const links=make('div');
    (n.sources||[]).forEach((url,i)=>{
      let host;
      try{host=new URL(url).hostname}catch{return}
      addLink(links,url,(i+1)+' · '+host);
    });
    root.append(links);
  }
  function renderResearch(note,history){
    const todayNote=note?.meta?.status==='research_note' && note.overlay_score===null;
    const box=$('note'),archive=$('archive');box.replaceChildren();archive.replaceChildren();
    show('researchStatus',todayNote?'研究核验 '+timeLabel(note.meta.updated_at):note?'公开市场快照':'暂不可用');
    if(todayNote){
      box.append(make('h3',note.headline),make('p','所用公开数据截至 '+note.meta.public_data_date+'。研究结论不改变价格评分。'));
      noteBody(box,note);
    }else box.append(make('p',note?'本次未附新增研究。历史结论及法规进展见下方。':'研究快照读取失败，请核对官方来源。'));
    if(!Array.isArray(history))archive.textContent='暂未读取到历史档案。';
    else for (const n of history){
      if(todayNote && n.updated_at===note.meta.updated_at && n.summary===note.summary)continue;
      const details=make('details');
      details.append(make('summary',timeLabel(n.updated_at)+' · '+n.headline));
      noteBody(details,n);archive.append(details);
    }
  }
  function render(){
    v=viewOf(data);
    rows=quarterQuotes(data);
    show('dates','德国 '+v.today+'　·　最近成交 '+(data.meta?.data_date||'—')+'　·　采集 '+timeLabel(data.meta?.checked_at)+'（德国）');
    show('quality','模型 '+(data.model?.version||'—')+' · '+(v.lag || data.meta?.status!=='ok'?'部分数据待核实':'公开来源正常'));
    show('errors',[...(data.meta?.errors||[]),...(!v.w?[v.status]:[])].join(' · '));
    const labels={eex_auction_report:'EEX 成交表',eex_auction_page:'拍卖日历',eex_cbam_reference:'EEX 参考价',ec_cbam_price:'欧委会价格',price_regulation:'定价条例'};
    $('sources').replaceChildren();
    for(const [k,url] of Object.entries(data.sources||{}))addLink($('sources'),url,labels[k]||k);
    const approvedCalendar=data.auction_calendars?.['2026']?.source;
    if(approvedCalendar)addLink($('sources'),approvedCalendar,'2026 拍卖日历原表');
    renderMarket();showQuarter();ledger();renderReplay();renderChart();
  }
  async function getJSON(url){
    const r=await fetch(url+'?t='+Date.now(),{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(15000)});
    if(!r.ok)throw Error('HTTP '+r.status);
    return r.json();
  }
  let loading=false;
  async function load(){
    if(loading)return;
    $('refreshBtn').disabled=loading=true;resetChecks();
    v.ready=false;ledger();show('status','刷新中 · 暂停判断');
    try{
      const [current,n,archive,reports]=await Promise.all(['data/current.json','data/research.json','data/history/notes/archive.json','../data/quarterly-summary.json'].map(url=>getJSON(url).catch(()=>null)));
      quota=Array.isArray(reports?.eu)?reports.eu:[];
      data=current?.meta?current:{meta:{errors:['行情读取失败，请刷新。']}};
      render();renderResearch(n,archive);
    }catch(error){
      data={meta:{errors:['数据格式异常，停止比较并核对来源。']}};quota=[];
      render();renderResearch(null,null);
    }finally{
      $('refreshBtn').disabled=loading=false;
    }
  }
  for(let year=Math.max(2027,Number(dayOf(new Date()).slice(0,4)));year>=2027;year--)$('year').add(new Option(String(year),String(year)));
  all('[data-q]').forEach(btn=>btn.addEventListener('click',()=>{q=Number(btn.dataset.q);showQuarter();ledger()}));
  $('intensity').addEventListener('input',showQuarter);
  $('finalAuction').addEventListener('input',auctionSensitivity);
  $('case').addEventListener('change',replayCase);
  $('ledger').addEventListener('submit',e=>e.preventDefault());
  $('ledger').addEventListener('input',e=>{
    if (['scope','year','quarter','cross','method'].includes(e.target.id))resetAmounts();
    if (!['verified','timing'].includes(e.target.id))resetChecks();
    if(dayOf(new Date())!==v.today || (!v.lag && auctionLag(data,new Date()))){resetChecks();render()}
    ledger();
  });
  $('clear').addEventListener('click',()=>{$('ledger').reset();resetAmounts();ledger()});
  setupProducts();
  $('quote').addEventListener('input',quote);
  function performance(){
    const a=input('actualTotal'),b=input('baseline');
    show('performance',$('backtested').checked && has(a) && has(b)?'实际成本较基准'+deltaText(a-b)+'。':'待核对可比性及两项成本。');
  }
  for(const id of ['actualTotal','baseline','backtested'])$(id).addEventListener('input',()=>{
    if(id!=='backtested')$('backtested').checked=false;
    performance();
  });
  for (const field of all('input'))field.autocomplete='off';
  $('refreshBtn').addEventListener('click',load);
  window.addEventListener('pageshow',event=>{if(event.persisted){resetChecks();load()}});
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden){resetChecks();ledger()}
    else if(v.today && (dayOf(new Date())!==v.today || !v.lag && auctionLag(data,new Date())))load();
  });
  setInterval(()=>{
    if(loading || !v.today)return;
    if(dayOf(new Date())!==v.today || (!v.lag && auctionLag(data,new Date())))load();
  },60000);
  performance();load();
}
