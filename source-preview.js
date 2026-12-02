(async () => {
  try {
    const response=await fetch('mainline-source.csv');
    if(!response.ok)throw Error('HTTP '+response.status);
    const raw=new TextDecoder('big5').decode(await response.arrayBuffer());
    // The supplied header and rows use unquoted fields, with no embedded commas.
    const [fields,...rows]=raw.trimEnd().split(/\r?\n/).map(line=>line.split(','));
    if(rows.some(row=>row.length!==fields.length))throw Error('CSV column count mismatch');
    const names=['已完工（路線覆蓋）','部分覆蓋','待查','超出比對範圍','無下一樁號'];
    const laneMap=new Map(data.map(r=>[r.code+','+(r.label.endsWith('北上')?'往北':'往南'),r]));
    const groups=new Map();
    rows.forEach((row,index)=>{
      const key=row[2]+','+row[3];
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push({row,index});
    });
    const status=Array(rows.length);
    for(const [key,group] of groups){
      const route=laneMap.get(key);
      if(route){const o=element('option',route.label);o.value=key;$('source-route').append(o);}
      group.sort((a,b)=>+a.row[5]- +b.row[5]);
      group.forEach(({row,index},i)=>{
        const end=group[i+1];
        const from=+row[5],to=end?+end.row[5]:null;
        if(to===null){status[index]=names[4];return;}
        if(!route||from<route.start||to>route.end||to<=from){status[index]=names[3];return;}
        const meters=route.categories[1].reduce((sum,[a,b])=>sum+Math.max(0,Math.min(b,to)-Math.max(a,from)),0);
        status[index]=meters===to-from?names[0]:meters?names[1]:names[2];
      });
    }
    for(const name of names)$('source-status').append(element('option',name));
    const header=element('tr');
    for(const name of ['執行完工',...fields])header.append(element('th',name));
    $('source-table').tHead.append(header);
    let page=0, filtered=[];
    const size=75;
    function draw(){
      const body=$('source-table').tBodies[0];
      body.replaceChildren();
      for(const i of filtered.slice(page*size,(page+1)*size)){
        const line=element('tr');
        for(const value of [status[i],...rows[i]])line.append(element('td',value));
        body.append(line);
      }
      $('source-info').textContent='共 '+rows.length.toLocaleString('zh-TW')+' 筆，符合篩選 '+filtered.length.toLocaleString('zh-TW')+' 筆。';
      $('source-page').textContent=filtered.length?'第 '+(page+1)+'／'+Math.ceil(filtered.length/size)+' 頁':'無符合資料';
      $('source-prev').disabled=page===0;
      $('source-next').disabled=(page+1)*size>=filtered.length;
    }
    function filter(){
      const route=$('source-route').value,state=$('source-status').value,q=$('source-search').value.trim().toLowerCase();
      filtered=rows.flatMap((r,i)=>(!route||route===r[2]+','+r[3])&&(!state||state===status[i])&&(!q||r.some(v=>v.toLowerCase().includes(q)))?[i]:[]);
      page=0;draw();
    }
    $('source-route').addEventListener('change',filter);
    $('source-status').addEventListener('change',filter);
    $('source-search').addEventListener('input',filter);
    $('source-prev').addEventListener('click',()=>{page--;draw();});
    $('source-next').addEventListener('click',()=>{page++;draw();});
    $('source-export').addEventListener('click',()=>{
      const escape=value=>'"'+value.replaceAll('"','""')+'"';
      const lines=[['執行完工',...fields],...rows.map((row,i)=>[status[i],...row])].map(r=>r.map(escape).join(','));
      const url=URL.createObjectURL(new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}));
      const a=element('a');a.href=url;a.download='國道主線_執行完工.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
    filter();
  }catch(error){
    $('source-info').textContent='無法載入主線資料，請重新整理頁面。';
    console.error(error);
  }
})();
