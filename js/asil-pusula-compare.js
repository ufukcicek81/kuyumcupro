/* Asil Kuyumcu Pro — Pusula İşlem Raporu ile kasa karşılaştırması.
 *
 * Pusula'nın işlem raporu Excel'indeki nakit hareketleri (NT = nakit tahsilat, NO = nakit ödeme) ile
 * programdaki kasa hareketleri tutar ve döviz cinsine göre eşleştirilir. Eşleşmeyenler ve tutarı farklı
 * olanlar listelenir. Bu modül yalnız karşılaştırır; hiçbir kaydı değiştirmez.
 */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.AsilPusulaCompare=factory();
})(typeof self!=='undefined'?self:this,function(){
  'use strict';

  function norm(v){
    return String(v==null?'':v).toLocaleLowerCase('tr-TR')
      .replace(/[çÇ]/g,'c').replace(/[ğĞ]/g,'g').replace(/[ıİ]/g,'i').replace(/[öÖ]/g,'o').replace(/[şŞ]/g,'s').replace(/[üÜ]/g,'u')
      .replace(/[^a-z0-9]/g,'');
  }
  function text(v){return String(v==null?'':v).trim()}
  /* "1,234.56" (Pusula), "1.234,56", 3.15 → sayı */
  function num(v){
    if(typeof v==='number')return isFinite(v)?v:0;
    var s=text(v).replace(/\s/g,'').replace(/[^0-9,.\-]/g,'');if(!s)return 0;
    if(s.indexOf(',')>=0&&s.indexOf('.')>=0){if(s.lastIndexOf(',')>s.lastIndexOf('.'))s=s.replace(/\./g,'').replace(',','.');else s=s.replace(/,/g,'');}
    else if(s.indexOf(',')>=0){s=/^-?\d{1,3}(,\d{3})+$/.test(s)?s.replace(/,/g,''):s.replace(',','.');}
    var n=Number(s);return isFinite(n)?n:0;
  }
  function cur(v){var c=text(v).toUpperCase().replace(/\.$/,'').replace(/\s/g,'');if(c==='TRY'||c==='TRL')c='TL';return c;}
  function r2(n){return Math.round(n*100)/100}
  /* "06.12.2026 11:01:33" veya Excel seri tarihi → ISO */
  function date(v){
    if(typeof v==='number'&&v>20000){var ms=Math.round((v-25569)*864e5);var d0=new Date(ms);return new Date(d0.getTime()+d0.getTimezoneOffset()*6e4).toISOString();}
    var m=text(v).match(/(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if(!m)return '';var y=Number(m[3]);if(y<100)y+=2000;
    return new Date(y,Number(m[2])-1,Number(m[1]),Number(m[4]||0),Number(m[5]||0),Number(m[6]||0)).toISOString();
  }

  /* Pusula işlem raporu satırlarından kasa hareketleri. */
  function parsePusula(rows){
    rows=rows||[];var hi=-1,ix={};
    for(var i=0;i<Math.min(rows.length,30);i++){
      var h=(rows[i]||[]).map(norm);
      if(h.indexOf('tip')>=0&&(h.indexOf('tarihsaat')>=0||h.indexOf('tarih')>=0)){hi=i;
        var first=function(k){return h.indexOf(k)};
        ix={firm:first('firmaunvani'),tip:first('tip'),date:h.indexOf('tarihsaat')>=0?first('tarihsaat'):first('tarih'),qty:first('miktar'),mil:first('milyem'),unit:first('birim'),amount:first('tutar'),desc:first('aciklama'),sat:first('satno')};
        if(ix.firm<0)ix.firm=0;break;}
    }
    if(hi<0)return {ok:false,error:'Başlık satırı bulunamadı (TIP ve TARIHSAAT sütunları olmalı). Pusula İşlem Raporu Excel\'ini yükleyin.',moves:[]};
    var out=[];
    for(var r=hi+1;r<rows.length;r++){
      var row=rows[r]||[],tip=text(row[ix.tip]).toUpperCase();if(tip!=='NT'&&tip!=='NO')continue;
      var c5=cur(row[ix.mil]),c9=cur(row[ix.unit]),c,a;
      if(c5==='TL'){c='TL';a=num(row[ix.qty]);}
      else if(c5&&!/^[\d.,\-]+$/.test(c5)){c=c5;a=num(row[ix.qty]);}
      else{c=c9||'TL';a=num(row[ix.amount]);}
      if(c==='HAS'||!a)continue;
      var firm=text(row[ix.firm]).replace(/^\d+\s*-\s*/,'');
      out.push({src:'pusula',line:r+1,date:date(row[ix.date]),rawDate:text(row[ix.date]),tip:tip,cur:c,amount:r2(tip==='NT'?a:-a),party:firm,desc:ix.desc>=0?text(row[ix.desc]):'',doc:ix.sat>=0&&text(row[ix.sat])&&text(row[ix.sat])!=='0'?text(row[ix.sat]):''});
    }
    return {ok:true,moves:out};
  }

  function totals(list){var t={};list.forEach(function(x){t[x.cur]=r2((t[x.cur]||0)+x.amount)});return t;}
  function tdist(a,b){var x=Date.parse(a.date||''),y=Date.parse(b.date||'');return isFinite(x)&&isFinite(y)?Math.abs(x-y):9e15;}

  /* p: Pusula hareketleri, a: Asil kasa hareketleri {cur, amount (+giriş/−çıkış), date, ...} */
  function compare(p,a,opts){
    opts=opts||{};var tolAbs=opts.tolAbs==null?100:opts.tolAbs,tolPct=opts.tolPct==null?0.06:opts.tolPct,maxHours=opts.maxHours==null?36:opts.maxHours;
    var usedA={},matched=[],near=[],onlyP=[];
    // 1) tutar ve cins aynı
    var restP=[];
    p.forEach(function(x){var best=-1,bd=0;a.forEach(function(y,j){if(usedA[j]||y.cur!==x.cur||Math.abs(y.amount-x.amount)>0.005)return;var d=tdist(x,y);if(best<0||d<bd){best=j;bd=d;}});
      if(best>=0){usedA[best]=1;matched.push({p:x,a:a[best]});}else restP.push(x);});
    // 2) aynı cins ve yön, tutar yakın → tutarı farklı
    restP.forEach(function(x){var best=-1,bd=0;a.forEach(function(y,j){if(usedA[j]||y.cur!==x.cur||(y.amount>0)!==(x.amount>0))return;var diff=Math.abs(y.amount-x.amount),lim=Math.max(tolAbs,Math.abs(x.amount)*tolPct);if(diff>lim)return;var td=tdist(x,y);if(td<9e15&&td>maxHours*36e5)return;var d=diff*1e6+tdist(x,y)/1e3;if(best<0||d<bd){best=j;bd=d;}});
      if(best>=0){usedA[best]=1;near.push({p:x,a:a[best],diff:r2(a[best].amount-x.amount)});}else onlyP.push(x);});
    var onlyA=a.filter(function(y,j){return !usedA[j]});
    var tp=totals(p),ta=totals(a),curs={};Object.keys(tp).concat(Object.keys(ta)).forEach(function(c){curs[c]=1});
    var summary=Object.keys(curs).sort(function(x,y){return x==='TL'?-1:y==='TL'?1:x.localeCompare(y)}).map(function(c){return {cur:c,pusula:tp[c]||0,asil:ta[c]||0,diff:r2((ta[c]||0)-(tp[c]||0))}});
    return {summary:summary,matched:matched,near:near,onlyPusula:onlyP,onlyAsil:onlyA};
  }

  return {parsePusula:parsePusula,compare:compare,num:num,date:date};
});
