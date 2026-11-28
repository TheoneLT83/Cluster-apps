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
    setTimeout(()=>{ assert.strictEqual(writes,w2,'readings not chosen: no asks'); console.log('hv probe ok'); },150);
  },350);
},200);
