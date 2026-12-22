(() => {
  'use strict';
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const countryNames=typeof Intl.DisplayNames==='function'?new Intl.DisplayNames('zh-CN',{type:'region',fallback:'none'}):null;
  const unknown='<span class="pr-unknown">未知</span>';
  const label=(name,text,tip='')=>'<tr><th scope="row">'+esc(name)+'</th><td><div class="pr-value">'+(text||unknown)+'</div>'+
    (tip?'<small class="pr-detail">'+esc(tip)+'</small>':'')+'</td></tr>';
  const source=name=>name?'<small class="pr-source">'+esc(name)+'</small>':'';
  const link=(url,name)=>'<a href="'+esc(url)+'" target="_blank" rel="noreferrer noopener">'+esc(name)+'</a>';
  const chip=(name,tone='')=>'<span class="pr-chip '+tone+'">'+esc(name)+'</span>';
  function flag(code){
    if(!/^[A-Z]{2}$/.test(code))return '';
    // Keep the table self-contained. Some Windows fonts lack flag emoji.
    const glyph=String.fromCodePoint(...[...code].map(c=>c.charCodeAt(0)+127397));
    if(code!=='US')return '<span class="pr-flag" aria-hidden="true">'+glyph+'</span>';
    const stars=Array.from({length:9},(_,y)=>Array.from({length:y%2?5:6},(_,x)=>
      '<circle cx="'+(1+x*2+(y%2))+'" cy="'+(.7+y*.7)+'" r=".25"/>').join('')).join('');
    return '<svg class="pr-us" aria-hidden="true" viewBox="0 0 29 13"><rect width="29" height="13" fill="#fff"/>'+
      '<path stroke="#bc233d" d="M0 .5h29M0 2.5h29M0 4.5h29M0 6.5h29M0 8.5h29M0 10.5h29M0 12.5h29"/>'+
      '<rect width="12" height="7" fill="#273872"/><g fill="#fff">'+stars+'</g></svg>';
  }
  function render(report,analysis,identity,fraud=IPFraud.evaluate(report)){
    const places=report.rows.filter(r=>r.kind==='geo').sort((a,b)=>Number(b.id==='ipinfo')-Number(a.id==='ipinfo'));
    const geo=places.filter(r=>r.status==='ok'&&r.data);
    const first=key=>geo.find(r=>r.data[key]);
    const fact=name=>identity.facts.find(f=>f.label===name)?.value;
    const locations=places.map(r=>{
      const d=r.status==='ok'?r.data||{}:{};
      const cc=/^[A-Z]{2}$/.test(d.country)?d.country:'';
      const country=cc&&countryNames?.of(cc);
      const locality=[country,d.region,d.city].filter(Boolean).join(' · ');
      return '<div class="pr-loc"><b>'+esc(r.name)+'</b><span>'+flag(cc)+(cc?'('+cc+') ':'')+
        esc(locality||(!cc&&(r.status==='ok'?'未知':IPReport.status[r.status]))||'')+'</span></div>';
    }).join('');
    const point=geo.find(({data:d})=>Number.isFinite(d.latitude)&&Number.isFinite(d.longitude));
    const lat=point?.data.latitude.toFixed(4),lon=point?.data.longitude.toFixed(4);
    const coords=point?esc(lat+', '+lon)+source(point.name)+
      link('https://www.openstreetmap.org/?mlat='+lat+'&mlon='+lon+'#map=10/'+lat+'/'+lon,'查看地图 ↗'):'';
    const orgRows=geo.filter(r=>r.data.asn&&'AS'+r.data.asn===analysis.asn);
    const owner=orgRows.find(r=>r.data.org&&r.data.domain)||orgRows.find(r=>r.data.org);
    const company=first('company'),carrier=orgRows.find(r=>r.data.isp);
    const org=owner?esc(owner.data.org)+(owner.data.domain?' <span class="pr-domain">— '+esc(owner.data.domain)+'</span>':'')+source(owner.name):'';
    const provider=company||carrier;
    const number=/^AS\d+$/.test(analysis.asn)?analysis.asn:'';
    const risks=analysis.flags.filter(f=>f.value===true).map(f=>f.name);
    const risk=analysis.risk;
    const riskInfo=Number.isFinite(risk)?
      '<strong class="pr-risk'+(risk>25?' elevated':'')+'">'+esc(risk)+' / 100</strong>'+source('IPQuery'):'<span class="pr-unknown">未取得风险分</span>';
    const riskNote=(risks.length?'来源标记了'+risks.join('、')+'。':'')+'IPQuery 分数大于 25 时纯度扣 15 分，不计入 IPCheck 欺诈风险。';
    const postal=first('postal');
    const rowData=key=>{
      // IPQuery's scoring key "hosting" means is_datacenter. Keep the two claims separate.
      const flags=geo.flatMap(({data})=>key==='datacenter'?[data.flags?.hosting]:
        [key==='hosting'?undefined:data.flags?.[key],data.privacy?.[key]]).filter(value=>typeof value==='boolean');
      const values=new Set(flags);
      return !flags.length?'unknown':values.size>1?'mixed':flags[0]?'yes':'no';
    };
    const marks=list=>list.map(([key,name])=>{
      const state=rowData(key),meaning={yes:'是',no:'否',unknown:'未知',mixed:'有分歧'}[state];
      const neutral=['anycast','mobile','satellite'].includes(key)&&state==='yes';
      return '<span class="pr-mark '+(neutral?'info':state)+'">'+name+' <b>'+meaning+'</b></span>';
    }).join('');
    const network=(analysis.rating.verdict==='是'?chip('住宅 IP','pr-good'):chip(analysis.network))+
      (analysis.rating.excellent?chip('纯度优秀','pr-good'):'')+
      chip(identity.native.value,identity.native.value==='原生特征'?'positive':'')+
      (identity.isp.value==='双 ISP 特征'?chip(identity.isp.value,'positive'):'');
    const fraudInfo='<span class="pr-fraud '+fraud.tone+'">'+
      (fraud.value?'<b>'+esc(fraud.value)+'</b><i class="pr-fraud-meter" aria-hidden="true"><i style="width:'+fraud.score+'%"></i></i>':'')+
      '<span>'+esc(fraud.level)+'</span></span>'+source('IPCheck · 本地评估')+
      '<button type="button" data-fraud-rules>计分规则</button>';
    const registered=fact('登记网段');
    const registration=['登记地区','登记主体','登记年限'].map(fact).filter(v=>v&&v!=='未知').join(' · ');
    return '<table class="pr-table" aria-label="IP 归属与风险"><tbody>'+
      label('IP 地址','<strong class="pr-address">'+esc(report.ip)+'</strong>'+chip('IPv'+report.version)+
        '<button type="button" data-copy-ip>复制地址</button><button type="button" data-save-ip title="仅保存这张表，包含查询的 IP 地址">保存图片</button>')+
      label('国家 / 地区',locations?'<div class="pr-places">'+locations+'</div>':'')+
      label('经纬度',coords,point?'IP 库估算位置，不能代表设备的精确位置。':'')+
      label('ASN',number?link('https://stat.ripe.net/'+number,number):'',analysis.asCompare.conflict?'多源 ASN 有分歧。':'')+
      label('ASN 所有者',org)+
      label('企业',provider?(company?'':chip('ISP'))+esc(company?.data.company||carrier?.data.isp)+source(provider.name):'',!company&&carrier?'仅取得接入运营商，未核实实际使用企业。':'')+
      label('IP 类型',network)+
      label('欺诈风险',fraudInfo,fraud.detail+' 反映网络风险信号，不代表个人欺诈概率。')+
      label('风险分',riskInfo,riskNote)+
      label('IP 范围',identity.prefix?esc(identity.prefix)+source('RIPEstat · 路由公告'):'',registered&&registered!=='未知'?'RDAP 登记网段 '+registered:'')+
      label('时区',esc(fact('地区时区')))+
      label('邮政编码',postal?esc(postal.data.postal)+source(postal.name):'')+
      label('隐私检测',marks([['vpn','VPN'],['proxy','代理'],['tor','Tor'],['relay','中继'],['hosting','托管']]))+
      label('网络检测',marks([['anycast','Anycast'],['mobile','移动网络'],['anonymous','匿名网络'],['satellite','卫星网络'],['datacenter','数据中心']]),
        '仅显示来源明确给出的标记。未知表示缺少资料。')+
      label('登记资料',registration?esc(registration)+source('RDAP'):'')+
      label('反向域名',esc(fact('反向域名')))+
      '</tbody></table>';
  }
  // Snapshot just the visible report fields, never the surrounding device or account checks.
  function snapshot(root,time) {
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    if(!ctx)throw Error('canvas unavailable');
    const family='"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif';
    const font='16px '+family, note='14px '+family, strong='600 16px '+family;
    const rows=[];
    const textOf=node=>node.textContent.trim().replace(/\s+/g,' ');
    let y=82;
    for(const tr of root.querySelectorAll('tr')){
      const [th,td]=tr.cells;
      const lines=[];
      const line=(value,muted=false)=>{
        ctx.font=muted?note:font;
        let current='';
        for(const char of value){
          if(ctx.measureText(current+char).width>696){
            lines.push({text:current,muted});
            current='';
          }
          current+=char;
        }
        if(current)lines.push({text:current,muted});
      };
      const value=td.querySelector('.pr-value').cloneNode(true);
      for(const el of value.querySelectorAll('button,[aria-hidden],a:not([href*="stat.ripe.net"])'))el.remove();
      const places=value.querySelectorAll('.pr-loc');
      if(places.length)for(const loc of places)line([...loc.children].map(textOf).join('　'));
      else line([...value.childNodes].map(textOf).filter(Boolean).join('   '));
      const detail=td.querySelector('.pr-detail');
      if(detail)line(textOf(detail),true);
      const height=24*Math.max(1,lines.length)+24;
      rows.push({title:textOf(th),lines,y,height});
      y+=height;
    }
    if(!rows.length||y>7800)throw Error('invalid report size');
    canvas.width=1800;canvas.height=2*(y+46);
    ctx.scale(2,2);
    const fill=(color,top,height)=>{ctx.fillStyle=color;ctx.fillRect(0,top,900,height)};
    function draw(text,x,baseline,face=font,color='#12233b'){
      ctx.fillStyle=color;ctx.font=face;ctx.fillText(text,x,baseline);
    }
    fill('#ffffff',0,y+46);fill('#0a65cc',0,5);
    draw('IPCheck',32,52,'bold 26px '+family,'#0066d3');
    draw('IP 归属与风险',161,51,strong);
    ctx.textAlign='right';draw(time||'',868,51,note,'#506481');ctx.textAlign='left';
    rows.forEach(({title,lines,y:top,height},i)=>{
      if(i%2===1)fill('#f3f7fd',top,height);
      draw(title,32,top+30,font,'#455b78');
      lines.forEach(({text,muted},j)=>draw(text,170,top+30+j*24,muted?note:i===0?strong:font,muted?'#536b87':'#12233b'));
    });
    draw('公开数据仅供参考。图片包含查询的 IP 地址，分享前请检查。',32,y+27,note,'#536b87');
    return canvas;
  }
  function imageBlob(root,time){
    return new Promise((resolve,reject)=>snapshot(root,time).toBlob(blob=>
      blob?resolve(blob):reject(Error('export failed')),'image/png'));
  }
  globalThis.IPProfile=Object.freeze({render,imageBlob});
})();
