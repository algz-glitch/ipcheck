// Convert Natural Earth 1:110m land (public domain) into a small decorative dot field.
// node tools/map.mjs /path/to/ne_110m_land.geojson
import fs from 'node:fs';
const geo = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const shapes = geo.features.flatMap(({geometry:g}) => g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
const inside = (poly,x,y) => {
  let yes = false;
  for (let i=0, j=poly.length-1; i<poly.length; j=i++) {
    const [ax,ay] = poly[i], [bx,by] = poly[j];
    if ((ay>y)!==(by>y) && x < (bx-ax)*(y-ay)/(by-ay)+ax) yes=!yes;
  }
  return yes;
};
const runs=[];
for(let y=8; y<=212; y+=5) {
  const lat=88-(y-8)/1.44;
  const cells = Array.from({length:111},(_,i)=>{
    const lon=(i*5-275)/(1.54*Math.cos(lat*Math.PI/430));
    return shapes.some(([p,...holes])=>inside(p,lon,lat)&&!holes.some(h=>inside(h,lon,lat)))?'1':'0';
  }).join('');
  for (const m of cells.matchAll(/1+/g))
    runs.push('M'+(m.index*5)+' '+y+'h'+((m[0].length-1)*5+.1));
}
fs.writeFileSync('src/world.path',runs.join('')+'\n');
