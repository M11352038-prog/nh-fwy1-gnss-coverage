(() => {
  const tm2='+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +units=m +no_defs';
  const projection=proj4(tm2,'WGS84');
  const location=(e,n)=>{
    const [lon,lat]=projection.forward([e,n]);
    return L.latLng(lat,lon);
  };
  const map=L.map('aerial-map',{maxZoom:22,zoomSnap:0.5});
  const qa=$('map-qa');
  const bounds=L.latLngBounds([]);
  const reset=()=>map.fitBounds(bounds,{padding:[32,32],maxZoom:14});
  const routeColors=['#26dcff','#ffb235','#d8a7ff','#ff72a9'];
  const maps={};
  for(const [id,layer] of Object.entries({photo:'PHOTO2',road:'EMAP'})){
    maps[id]=L.tileLayer('https://wmts.nlsc.gov.tw/wmts/'+layer+'/default/GoogleMapsCompatible/{z}/{y}/{x}',{
      maxNativeZoom:19,maxZoom:22,noWrap:true,
      attribution:'<a href="https://maps.nlsc.gov.tw/S09SOA/pro/Wmts_ajax_list.jsp">國土測繪中心</a>'
    });
    maps[id].on('tileerror',()=>{if($('basemap').value===id){tileFailed=true;showStatus();}});
  }
  let tileFailed=false;
  const activePoints=new Set();
  const pointLayers=new Map();
  const pending=new Map();
  const failed=new Set();
  const canv=L.DomUtil.create('canvas','gnss-canvas',map.getContainer());
  Object.assign(canv.style,{position:'absolute',inset:'0',zIndex:'450',pointerEvents:'none',height:'100%',width:'100%',background:'transparent'});
  let frame;
  function showStatus(){
    const messages=[];
    if(tileFailed)messages.push('部分底圖圖磚載入失敗，可切換底圖或稍後重試。');
    if(pending.size)messages.push('正在載入 GNSS 點位。');
    if(failed.size)messages.push([...failed].map(i=>data[i].label).join('、')+'的 GNSS 點位載入失敗，請關閉圖層後重開。');
    if(activePoints.size)messages.push([...activePoints].sort().filter(i=>pointLayers.has(i)).map(i=>data[i].label+' '+pointFiles[i].points.toLocaleString('zh-TW')+' 點').join(' · '));
    qa.textContent=messages.filter(Boolean).join(' ');
  }
  function view(){
    const size=map.getSize(), top=map.getPixelBounds().min;
    return {size,top,scale:map.options.crs.scale(map.getZoom())/256};
  }
  function drawPoints(){
    const {size,top,scale}=view(), ratio=devicePixelRatio||1;
    canv.width=Math.round(size.x*ratio);canv.height=Math.round(size.y*ratio);
    const ctx=canv.getContext('2d');ctx.scale(ratio,ratio);
    const radius=map.getZoom()>=17?2.8:1.45;
    for(const i of [...activePoints].sort()){
      const route=pointLayers.get(i);
      if(!route)continue;
      ctx.fillStyle=routeColors[i];
      for(let j=0;j<route.xy.length;j+=2){
        const x=route.xy[j]*scale-top.x,y=route.xy[j+1]*scale-top.y;
        if(x<0 || y<0 || x>size.x || y>size.y)continue;
        ctx.fillRect(x-radius,y-radius,2*radius,2*radius);
      }
    }
  }
  function scheduleDraw(){
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(drawPoints);
  }
  async function loadPoints(i){
    if(pointLayers.has(i)||pending.has(i))return;
    const meta=pointFiles[i];
    failed.delete(i);
    pending.set(i,true);showStatus();
    try{
      const response=await fetch(meta.file);
      if(!response.ok)throw Error(String(response.status));
      const raw=new DataView(await response.arrayBuffer());
      if(raw.byteLength!==meta.points*9)throw Error('Point file size mismatch');
      const xy=new Float64Array(meta.points*2);
      for(let j=0;j<meta.points;j++){
        const k=j*9;
        const p=map.project(location(raw.getUint32(k,true)/1000,raw.getUint32(k+4,true)/1000),0);
        xy[j*2]=p.x;xy[j*2+1]=p.y;
      }
      pointLayers.set(i,{raw,xy});
    }catch(error){
      failed.add(i);console.error(error);
    }finally{
      pending.delete(i);showStatus();scheduleDraw();
    }
  }
  function switchBasemap(){
    tileFailed=false;
    Object.values(maps).forEach(layer=>map.removeLayer(layer));
    const layer=maps[$('basemap').value];
    if(layer)layer.setOpacity(Number($('photo-opacity').value)/100).addTo(map);
    showStatus();
  }
  function option(label,checked,change){
    const wrapper=element('label');
    const input=element('input');
    input.type='checkbox';input.checked=checked;
    input.addEventListener('change',()=>change(input.checked));
    wrapper.append(input,label);
    return wrapper;
  }
  const initialAlerts=[];
  const redBoxes=new Map();
  const gapLines=L.layerGroup().addTo(map);
  data.forEach((route,i)=>{
    const row=element('div');row.className='layer-row';
    const title=element('strong',route.label);
    title.style.borderLeft='5px solid '+routeColors[i];title.style.paddingLeft='6px';
    row.append(title);
    const reference=[], byStatus=colors.map(()=>[]);
    const auxiliaryStarts=new Set(route.laneDetails.filter(([, , auxiliary])=>auxiliary.length>0).map(([start])=>start));
    const alerts=L.layerGroup();
    const status=new Uint8Array(route.end);
    route.categories.forEach((ranges,s)=>ranges.forEach(([a,b])=>status.fill(s,a,b)));
    for(const [a,b,e,n,x,y] of route.map){
      const at=m=>location(e+(m-a)*(x-e)/(b-a),n+(m-a)*(y-n)/(b-a));
      const endpoints=[at(a),at(b)];
      endpoints.forEach(p=>bounds.extend(p));
      if(!auxiliaryStarts.has(a))reference.push(endpoints);
      for(let start=a;start<b;){
        let stop=start+1;
        while(stop<b && status[stop]===status[start])stop++;
        byStatus[status[start]].push([at(start),at(stop)]);start=stop;
      }
    }
    const baseline=L.polyline(reference,{color:'#fff',weight:3,dashArray:'6 5',interactive:false});
    const coverage=L.layerGroup(byStatus.map((segments,s)=>L.polyline(segments,{color:colors[s],weight:5,interactive:false})));
    for(const [from,to] of route.gaps){
      const box=L.latLngBounds([]);
      const lengths=new Map();
      const gapGeometry=colors.map(()=>[]);
      for(const [a,b,e,n,x,y] of route.map){
        const start=Math.max(from,a),stop=Math.min(to,b);
        if(start>=stop)continue;
        for(const m of [start,stop]){
          const px=e+(m-a)*(x-e)/(b-a),py=n+(m-a)*(y-n)/(b-a);
          box.extend(location(px-8,py-8)).extend(location(px+8,py+8));
        }
        for(let m=start;m<stop;){
          const type=status[m];
          let next=m+1;
          while(next<stop && status[next]===type)next++;
          const at=k=>location(e+(k-a)*(x-e)/(b-a),n+(k-a)*(y-n)/(b-a));
          gapGeometry[type].push([at(m),at(next)]);
          lengths.set(type,(lengths.get(type)??0)+next-m);
          m=next;
        }
      }
      if(!box.isValid())continue;
      const popup=element('div');
      popup.append(element('strong',route.label),element('div',fmt(from)+'–'+fmt(to)+'（'+(to-from)+' 公尺）'));
      for(const [type,length] of [...lengths].sort((a,b)=>a[0]-b[0])){
        popup.append(element('div',labels[type]+' '+length+' 公尺'));
      }
      const rectangle=L.rectangle(box,{color:'#ff3935',weight:3,fillColor:'#ff3935',fillOpacity:0.12,bubblingMouseEvents:false})
        .bindPopup(popup).addTo(alerts);
      const trace=L.layerGroup(gapGeometry.flatMap((segments,type)=>segments.length?[
        L.polyline(segments,{color:type===0?"#ff3935":type===2?"#ff9d27":colors[type],weight:6,bubblingMouseEvents:false}).bindPopup(popup.cloneNode(true))
      ]:[]));
      redBoxes.set(i+":"+from,{rectangle,alerts,length:to-from,popup,trace,box,route,from,to});
    }
    initialAlerts.push(alerts);
    row.append(option('GNSS 點',i===0,on=>{
      if(on){activePoints.add(i);loadPoints(i);}else activePoints.delete(i);
      showStatus();scheduleDraw();
    }),option('CSV 基準線',false,on=>on?baseline.addTo(map):map.removeLayer(baseline)),
    option('覆蓋結果',false,on=>on?coverage.addTo(map):map.removeLayer(coverage)),
    option('差異警示',true,on=>{if(on)alerts.addTo(map);else map.removeLayer(alerts);refreshPlan();}));
    $('map-layer-options').append(row);
  });
  map.on('move zoom resize viewreset',scheduleDraw);
  map.on('click',event=>{
    const {top,scale}=view();
    let found, distance=9**2;
    for(const i of activePoints){
      const layer=pointLayers.get(i);
      if(!layer)continue;
      for(let j=0;j<layer.xy.length;j+=2){
        const dx=layer.xy[j]*scale-top.x-event.containerPoint.x;
        const dy=layer.xy[j+1]*scale-top.y-event.containerPoint.y;
        const d=dx*dx+dy*dy;
        if(d<distance){distance=d;found={i,raw:layer.raw,k:j/2*9};}
      }
    }
    if(!found)return;
    const {i,raw,k}=found;
    const e=raw.getUint32(k,true)/1000,n=raw.getUint32(k+4,true)/1000;
    const ll=location(e,n),mask=raw.getUint8(k+8);
    const contents=element('div');
    contents.append(element('strong',data[i].label),element('div',['PL','PR','SL','SR'].filter((_,j)=>mask&(1<<j)).join(' / ')),
      element('div','TWD97 E '+e.toFixed(3)+'　N '+n.toFixed(3)),
      element('div','WGS84 '+ll.lat.toFixed(8)+', '+ll.lng.toFixed(8)));
    L.popup().setLatLng(ll).setContent(contents).openOn(map);
  });
  $('basemap').addEventListener('change',switchBasemap);
  $('photo-opacity').addEventListener('input',e=>maps[$('basemap').value]?.setOpacity(+e.target.value/100));
  $('map-reset').addEventListener('click',reset);
  reset();switchBasemap();
  initialAlerts.forEach(layer=>layer.addTo(map));
  L.control.scale({imperial:false}).addTo(map);
  const planLines=plans.map(plan=>{
    const popup=element('div');
    popup.append(element('strong',plan.name));
    if(plan.description)popup.append(element('div',plan.description));
    if(plan.ramp)popup.append(element('div','高架引道 · 里程歸屬待核對'));
    return L.polyline(plan.line.map(([lon,lat])=>[lat,lon]),{
      color:plan.ramp?'#aa62df':'#2588fa',weight:5,opacity:0.9,dashArray:'9 6',bubblingMouseEvents:false
    }).bindPopup(popup);
  });
  const planLayer=L.layerGroup().addTo(map);
  const planInputs=plans.map((plan,i)=>{
    const label=option(plan.name,true,refreshPlan);
    const matched=plan.results.reduce((sum,[,,a,b])=>sum+b-a,0);
    label.append(element('small',plan.ramp?'高架引道待核對':matched?'可補 '+matched+' 公尺':'未匹配現有紅框'));
    $('plan-list').append(label);
    return label.querySelector('input');
  });
  function estimate(inputs){
    const byBox=new Map();
    for(const i of inputs){
      for(const [route,from,a,b] of plans[i].results){
        const key=route+':'+from;
        if(!byBox.has(key))byBox.set(key,new Set());
        for(let m=a;m<b;m++)byBox.get(key).add(m);
      }
    }
    const added=[...byBox.values()].reduce((sum,meters)=>sum+meters.size,0);
    const closed=[...byBox].filter(([key,meters])=>meters.size===redBoxes.get(key).length).length;
    return {byBox,added,closed};
  }
  const allPlan=estimate(plans.map((_,i)=>i));
  $('plan-all').textContent='全部 '+plans.length+' 條完成情境：'+pct(covered+allPlan.added,target)+'，增加 '+allPlan.added+' 公尺，預估解除 '+allPlan.closed+'／'+redBoxes.size+' 個紅框。';
  function refreshPlan(){
    const selected=planInputs.flatMap((input,i)=>input.checked?[i]:[]);
    const {byBox,added,closed}=estimate(selected);
    $('plan-summary').textContent='已選 '+selected.length+'／'+plans.length+' 條 · '+pct(covered,target)+' → '+pct(covered+added,target)+'（+'+(100*added/target).toFixed(2)+' 個百分點）· 解除 '+closed+' 個紅框，剩 '+(redBoxes.size-closed)+' 個。';
    planLayer.clearLayers();
    if($('show-plans').checked)selected.forEach(i=>planLayer.addLayer(planLines[i]));
    const preview=$('forecast-map').checked;
    gapLines.clearLayers();
    for(const [key,{rectangle,alerts,length,popup,trace}] of redBoxes){
      const matched=byBox.get(key)?.size??0;
      if(preview&&matched===length)alerts.removeLayer(rectangle);
      else if(!alerts.hasLayer(rectangle))alerts.addLayer(rectangle);
      if($("gap-lines").checked&&map.hasLayer(alerts)&&!(preview&&matched===length))gapLines.addLayer(trace);
      popup.querySelector('.forecast-detail')?.remove();
      if(preview&&matched>0&&matched<length){
        const note=element('div','補收後預估剩 '+(length-matched)+' 公尺');
        note.className='forecast-detail';popup.append(note);
      }
    }
  }
  [...redBoxes.values()].sort((a,b)=>b.length-a.length).slice(0,6).forEach(({box,route,from,to,length,popup})=>{
    const button=element("button",route.label+" "+fmt(from)+"–"+fmt(to)+" · "+length+" m");
    button.type="button";button.className="download";
    button.addEventListener("click",()=>{
      map.getContainer().scrollIntoView({block:"center"});
      map.fitBounds(box,{maxZoom:18,padding:[40,40]});
      L.popup().setLatLng(box.getCenter()).setContent(popup.cloneNode(true)).openOn(map);
    });
    $("gap-shortlist").append(button);
  });
  $("gap-lines").addEventListener("change",refreshPlan);
  $('show-plans').addEventListener('change',refreshPlan);
  $('forecast-map').addEventListener('change',refreshPlan);
  $('plan-select-all').addEventListener('click',()=>{planInputs.forEach(input=>input.checked=true);refreshPlan();});
  $('plan-select-none').addEventListener('click',()=>{planInputs.forEach(input=>input.checked=false);refreshPlan();});
  refreshPlan();
  map.createPane('lane-reference').style.zIndex='390';
  const laneLayers=L.layerGroup().addTo(map);
  const laneTypes=['主線','輔助類','待分類'];
  const laneStyles=[
    {color:'#16a99b',weight:8},
    {color:'#ffcf40',weight:5,dashArray:'7 7'},
    {color:'#c98aff',weight:8,dashArray:'4 5'}
  ];
  const totals=[0,0,0];
  function laneSummary(label,meters){
    const row=element('tr');
    row.append(element('th',label));
    meters.forEach(m=>row.append(element('td',(m/1000).toFixed(3)+' 車道公里')));
    $('lane-table').append(row);
  }
  data.forEach((route,i)=>{
    const item=element('option',route.label);item.value=i;$('lane-route').append(item);
    laneSummary(route.label,route.laneClasses);
    route.laneClasses.forEach((meters,j)=>totals[j]+=meters);
  });
  laneSummary('合計',totals);
  const laneChecks=laneTypes.map((label,i)=>{
    const checkbox=option(label,false,showLanes);
    checkbox.style.borderBottom='3px solid '+laneStyles[i].color;
    $('lane-controls').append(checkbox);
    return checkbox.querySelector('input');
  });
  function showLanes(){
    laneLayers.clearLayers();
    const route=data[+$('lane-route').value];
    const details=new Map(route.laneDetails.map(row=>[row[0],row]));
    for(const [a,b,e,n,x,y] of route.map){
      const entry=details.get(a);
      if(!entry)continue;
      const [,main,aux,unknown]=entry;
      const counts=[main,aux.length,unknown];
      for(const [i,input] of laneChecks.entries()){
        if(!input.checked||!counts[i])continue;
        const popup=element('div');
        popup.append(element('strong',route.label+' · '+fmt(a)+'–'+fmt(b)),
          element('div','主線 '+main+' 車道 · 輔助類 '+aux.length+' 車道 · 待分類 '+unknown+' 車道'));
        if(aux.length)popup.append(element('div',aux.map(([type,width])=>type+' '+width+' m').join('、')));
        L.polyline([location(e,n),location(x,y)],{...laneStyles[i],pane:'lane-reference',bubblingMouseEvents:false})
          .bindPopup(popup).addTo(laneLayers);
      }
    }
  }
  $('lane-route').addEventListener('change',showLanes);
  activePoints.add(0);loadPoints(0);
})();
