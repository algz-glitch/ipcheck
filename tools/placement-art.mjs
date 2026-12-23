const repeat=(n,draw)=>Array.from({length:n},(_,i)=>draw(i)).join('');
export const globe = `<svg class="pc-globe" aria-hidden="true" viewBox="0 0 380 380" fill="none">
<defs>
  <radialGradient id="pc-atmosphere"><stop offset=".57" stop-color="#2f91ff" stop-opacity="0"/><stop offset=".75" stop-color="#42b5ff" stop-opacity=".72"/><stop offset="1" stop-color="#007aff" stop-opacity="0"/></radialGradient>
  <radialGradient id="pc-body" cx=".63" cy=".74" r=".77">
    <stop stop-color="#002a76"/><stop offset=".58" stop-color="#0559d8"/><stop offset=".84" stop-color="#248cfe"/><stop offset=".97" stop-color="#62ceff"/><stop offset="1" stop-color="#dcfdff"/>
  </radialGradient>
  <linearGradient id="pc-orbit" x1="0" y1=".4" x2="1" y2=".65"><stop stop-color="#8eebff" stop-opacity="0"/><stop offset=".5" stop-color="white"/><stop offset="1" stop-color="#82f2ff"/></linearGradient>
  <radialGradient id="pc-star"><stop stop-color="white"/><stop offset=".21" stop-color="white"/><stop offset=".28" stop-color="#75efff"/><stop offset="1" stop-color="#21edff" stop-opacity="0"/></radialGradient>
  <clipPath id="pc-world"><circle r="137"/></clipPath>
</defs>
<g transform="translate(202 203) rotate(-24)">
  <circle r="182" fill="url(#pc-atmosphere)"/>
  <circle r="150" stroke="#a5ebff" stroke-opacity=".45" stroke-dasharray="1 4"/>
  <circle r="164" stroke="#d0f7ff" stroke-width=".6" stroke-opacity=".48"/>
  <ellipse rx="205" ry="46" stroke="#d5f6ff" stroke-opacity=".48" transform="rotate(-14)"/>
  <circle r="137" fill="url(#pc-body)"/>
  <g clip-path="url(#pc-world)" transform="rotate(43)" stroke="#bceeff" stroke-width=".7">
    ${repeat(10,i=>'<ellipse rx="'+(137*Math.sin((i+1)*Math.PI/21)).toFixed(2)+'" ry="137" opacity=".43"/>')}
    ${repeat(15,i=>{const y=138*Math.sin((i-7)*Math.PI/16);return '<ellipse cy="'+(y+6).toFixed(2)+'" rx="147" ry="'+(31-16*Math.abs(y/138)).toFixed(2)+'" opacity=".38"/>'})}
    <path d="M-120 -70Q-15 -150 109 -53 Q51 -59 1 -5 Q-34 -98 -120 -70M1 -5Q53 22 43 128M1 -5Q-79 -17 -122 62" stroke-width="1.35" stroke="white"/>
    <g fill="url(#pc-star)" stroke="none"><circle cx="-120" cy="-70" r="15"/><circle cx="109" cy="-53" r="15"/><circle cx="1" cy="-5" r="17"/><circle cx="-122" cy="62" r="13"/></g>
  </g>
  <path d="M-200 -8C-227 66 142 55 202 7" stroke="url(#pc-orbit)" stroke-width="1.6" transform="rotate(-14)"/>
  <path d="M-118 -100C-51 -142 98 -93 133 -38" stroke="#e0fbff" stroke-width="1.2" stroke-dasharray="3 4"/>
  <g fill="url(#pc-star)"><circle cx="-120" cy="-111" r="12"/><circle cx="-123" cy="64" r="13"/><circle cx="0" cy="-164" r="9"/></g>
</g></svg>`;
export const wave=`<svg viewBox="0 0 440 190" fill="none" aria-hidden="true" class="pc-wave"><g stroke="#0da4ad" opacity=".4" stroke-width=".8">${repeat(26,i=>'<path d="M0 '+(190+i*1.8)+' Q100 '+(185-i*3)+' 190 '+(68+i*3)+' T440 '+(66-i*5)+'"/>')}</g></svg>`;
