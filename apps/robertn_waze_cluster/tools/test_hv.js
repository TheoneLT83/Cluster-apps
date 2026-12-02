'use strict';
/* app/hv_data.js probe(): after a start, eDrive is asked for the charge a few times while the battery's readings are
 * chosen and its file is not there; not once it answers, not while they are not chosen. Run: node tools/test_hv.js */
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert');
const m=require(path.join(__dirname, '..', 'app', 'hv_data.js')); const HvData=m.HvData||m;
const d=fs.mkdtempSync(path.join(os.tmpdir(),'hv-')), file=path.join(d,'s.json'), wanted=path.join(d,'w.json');
let asked=true, writes=0;
const hv=new HvData({file, wantedFile:wanted, asked:()=>asked, probes:[50,300], probeMs:120});
const orig=fs.renameSync; fs.renameSync=function(a,b){ if(b===wanted) writes++; return orig.apply(this,arguments); };
hv.probe();
setTimeout(()=>{ assert(writes>=10&&writes<=14,'first probe writes '+writes); assert(JSON.parse(fs.readFileSync(wanted)).soc===true);
  // eDrive answers: the second probe writes nothing
  fs.writeFileSync(file, JSON.stringify({t:Date.now(),soc:80})); const w=writes;
  setTimeout(()=>{ assert.strictEqual(writes,w,'no asks once the file is there'); assert(hv.installed());
    // not asked: nothing
    const hv2=new HvData({file:path.join(d,'none.json'), wantedFile:wanted, asked:()=>false, probes:[20], probeMs:50}); const w2=writes; hv2.probe();
    setTimeout(()=>{ assert.strictEqual(writes,w2,'readings not chosen: no asks');
      // the car in use again (main.js: MoreData 'inUse'): probe() asks again while the file is not there
      fs.unlinkSync(file); const w3=writes; hv.probe();
      setTimeout(()=>{ assert(writes>w3,'asked again after probe()'); inUse(); },200);
    },150);
  },350);
},200);

// MoreData: 'inUse' once the car is in use again after it was locked and left, not for the first state or a repeat
function inUse() {
  const {MoreData}=require(path.join(__dirname, '..', 'app', 'more_data.js'));
  const hs={}; const signals={ watch(iface, id, h){ Object.assign(hs, h); return Promise.resolve(); } };
  const md=new MoreData({signals}); let n=0; md.on('inUse',()=>n++); md.start();
  hs.VehicleCondition({statusConditionVehicle:10}); assert.strictEqual(n,0,'first state: no inUse');
  hs.VehicleCondition({statusConditionVehicle:2}); hs.VehicleCondition({statusConditionVehicle:10}); hs.VehicleCondition({statusConditionVehicle:8});
  assert.strictEqual(n,1,'inUse once after locked and left');
  spike();
  console.log('hv probe ok'); process.exit(0);   // MoreData's gearbox timer has no stop
}

// a flick of the eDRIVE needle (fast kW far from the battery's reading): the reading until one comes near it or it holds
function spike() {
  const h=new HvData({file:path.join(d,'none.json')}); const realNow=Date.now; let now=realNow();
  Date.now=()=>now;
  const at=(kw,kwRead,fast)=>{ h.last={t:now,kw,kwRead,fast}; return h.power(); };
  assert.strictEqual(at(12,10,true),12,'near the reading: the fast kW');
  assert.strictEqual(at(100,10,true),10,'a jump: the reading');
  now+=900; assert.strictEqual(at(98,10,true),10,'still the reading');
  now+=200; assert.strictEqual(at(14,12,true),14,'the flick gone: the fast kW');
  assert.strictEqual(at(-60,-5,true),-5,'a brake flick: the reading');
  now+=400; assert.strictEqual(at(-55,-48,true),-55,'a reading near it: the fast kW');
  assert.strictEqual(at(90,10,true),10,'a jump again');
  now+=m.CONFIRM_MS; assert.strictEqual(at(90,10,true),90,'held CONFIRM_MS: the fast kW');
  assert.strictEqual(at(90,10,false),90,'not the fast kW: as it is');
  Date.now=realNow;
}
