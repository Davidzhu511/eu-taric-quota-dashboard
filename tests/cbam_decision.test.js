'use strict';
const assert=require('node:assert/strict');
const {dateLabel,viewOf,signals,priceReason,checkpoint,decision,quarterQuotes,cashPerTonne,forward}=require('../cbam/app.js');
assert.equal(dateLabel('4 January 2027'),'2027-01-04');
assert.equal(dateLabel('6 July 2026'),'2026-07-06');
assert.equal(dateLabel('2026-10-05'),'2026-10-05');
const now=new Date('2027-02-08T06:45:00Z'); // Monday in Germany
const current={price:84.06,formation_week:'2027-01-25',kind:'official',published:'2027-02-01',valid_from:'2027-02-02',valid_to:'2027-02-08'};
const next={price:86.93,formation_week:'2027-02-01',kind:'official',published:'2027-02-08',valid_from:'2027-02-09',valid_to:'2027-02-15'};
const windowData={mode:'live',as_of:'2027-02-08',current,next,next_effective_from:'2027-02-09',official_source_verified:true,
  market_source_verified:true,actionable:true,threshold:2,spread:2.87,impact_per_1000:2870,spread_points:60,
  history_weeks:26,percentile:.9231,history_points:3.1,score:63.1};
const meta={checked_at:'2027-02-08T06:00:00Z',auctions_due_through:'2027-02-07',status:'ok',errors:[]};
const data={meta,procurement_window:windowData,official_weekly_prices:[current,next]};
const v=viewOf(data,now);
assert.equal(v.ready,true);
assert.deepEqual(signals(v.w),{spread:true,score:false,low:false});
assert.match(priceReason(v.w)[0],/提前/);
const high={...windowData,spread:-.1,score:68.5,percentile:0,history_points:40,spread_points:28.5};
assert.deepEqual(signals(high),{spread:false,score:true,low:true});
assert.match(priceReason(high)[0],/暂不提前/);
assert.equal(signals({...high,score:65}).score,true);
assert.equal(signals({...high,percentile:.2}).low,true);
assert.equal(signals({...high,history_weeks:25}).score,null);
assert.equal(signals({...high,spread:null}).spread,null);
assert.equal(signals({...high,spread:-2}).spread,true);
assert.equal(signals({...high,spread:2.01,threshold:2.2}).spread,false);
assert.equal(viewOf(data,new Date('2027-02-08T23:10:00Z')).w,null);
assert.equal(viewOf({...data,official_weekly_prices:[current,current]},now).w,null);
assert.equal(viewOf({...data,meta:{...meta,status:'degraded'}},now).ready,false);
assert.equal(viewOf({...data,meta:{...meta,auctions_due_through:'2027-02-04'}},now).ready,false);
assert.equal(viewOf({...data,procurement_window:{...windowData,spread:0}},now).ready,false);
const early={...data,procurement_window:null,meta:{...meta,checked_at:'2027-02-05T20:00:00Z',auctions_due_through:'2027-02-05'},
  morning_window:{...windowData,evidence_as_of:'2027-02-05',actionable:false,next:{...next,kind:'complete_estimate',volume:100,auctions:4}}};
assert.equal(viewOf(early,now).w.evidence_as_of,'2027-02-05');
assert.equal(viewOf(early,now).ready,false);
assert.equal(viewOf(early,now).w.spread,2.87);
const partial={...next,kind:'partial_estimate',volume:66,planned_volume:100,auctions:4};
const market=quote=>viewOf({...data,procurement_window:{...windowData,next:quote}},now);
assert.equal(market(partial).ready,false);
assert.equal(market({...partial,volume:67,auctions:2}).ready,false);
assert.equal(market({...partial,volume:67}).ready,true);
assert.equal(viewOf({...early,morning_window:{...early.morning_window,evidence_as_of:'2027-02-08'}},now).w,null);
assert.equal(viewOf({...data,morning_window:early.morning_window},now).morning,false);
assert.equal(checkpoint(2027,2,1),'2027-06-30');
assert.equal(checkpoint(2027,1,1),null);
assert.equal(checkpoint(2027,3,2),'2027-09-30');
assert.equal(checkpoint(2027,4,4),null);
assert.equal(checkpoint(2026,3,1),null);
assert.equal(checkpoint(2027,3,0),null);
const ledger={scope:'quarter',year:2027,quarter:2,cross:1,method:'default',basis:600,verified:true,held:220,target:300,
  flex:1000,cost:.1,timing:true,cutoff:'2027-02-08'};
const decide=(f={},field={})=>decision({...v,...field},{...ledger,...f});
assert.equal(decide().gap,80);
assert.equal(decide({},{w:high}).code,'gap');
assert.equal(decide({},{simulation:true,ready:false}).code,'gap');
assert.equal(decide({},{w:null,ready:false}).code,'gap');
for(const change of [{verified:false},{held:null},{target:null},{target:299},{held:-1},{basis:601},{cross:0},{quarter:1},{method:''}]){
  assert.equal(decide(change).gap,null);
}
ledger.held=300;
assert.equal(decide({scope:'fixed'}).code,'fixed');
assert.equal(decide({scope:'fixed'}).due,'2027-09-30');
assert.equal(decide().code,'advance');
assert.equal(decide().net,2770);
assert.equal(decide({cost:2.87}).code,'hold');
assert.equal(decide({cost:null}).code,'cost');
assert.equal(decide({flex:0}).code,'none');
assert.equal(decide({timing:false}).code,'blocked');
assert.equal(decide({cutoff:'2027-02-07'}).code,'blocked');
assert.equal(decide({cutoff:'2027-02-10'}).code,'blocked');
assert.equal(decide({},{w:high}).code,'hold');
assert.equal(decide({},{w:{...windowData,spread:-2,score:3.1}}).code,'defer');
assert.equal(decide({},{w:{...windowData,next:{...next,kind:'complete_estimate'}}}).code,'estimate');
assert.equal(decide({},{ready:false}).net,null);
assert.equal(cashPerTonne(null,1),null);
assert.equal(cashPerTonne(85.61,0),0);
assert.equal(cashPerTonne(85.61,.10).toFixed(2),'8.56');
assert.equal(forward(2034,80,2,1).cost,160);
assert.equal(forward(2027,100,2,1).cost,105);
assert.equal(forward(2035,100,2,1),null);
const q={...data,official_cbam_prices:[{year:2026,quarter:4,price:null},{year:2027,quarter:4,price:98}],
 auction_analytics:{quarterly:[{year:2026,quarter:4,price:85.61,volume:55,auctions:2}]}};
assert.equal(quarterQuotes(q)[3].price,85.61);
assert.equal(quarterQuotes(q)[3].official,false);
q.official_cbam_prices[0].price=84;
assert.equal(quarterQuotes(q)[3].price,84);
assert.equal(quarterQuotes(q)[3].official,true);
console.log('CBAM decision checks passed');
