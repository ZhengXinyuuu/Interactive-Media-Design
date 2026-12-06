const homeCanvas = document.getElementById('home-island');
const homeIsland = new IslandView(homeCanvas, document.getElementById('home-island-models'));
homeIsland.lookoutLevel = 2;
homeIsland.tilt = .72;
homeIsland.zoom = .86;
homeIsland.displayScale = (item) => item.previewScale ?? 1;
homeIsland.items = [
  [20,4.2,.65,1.24],
  [0,-6.1,-2.81,.84],[0,-.78,-5.12,.86],
  [1,-4.7,.8,.94],[1,-2.64,4.2,.78],[1,-1.85,-3.56,.72],
  [0,1.79,-3.85,1.03],[0,3.62,-3.96,.96],[0,5.92,-3.4,1.05],
  [0,6.82,-1.95,.82],[0,7.26,.05,.93],[0,5.29,-1.37,.78],
  [1,1.77,-1.82,.81],[1,2.89,-2.63,1.09],[1,2.6,-.16,.76],
  [1,4.62,-2.63,.85],[1,6.2,-.78,.94],[1,5.57,.91,.79],
  [1,6.67,1.19,.94],[1,5.73,2.85,.83],[1,6.58,3.22,.74],
  [1,4.67,3.82,1.04],[1,2.89,5.15,.83],[1,1.44,5.44,.70],
  [5,2.27,4.01,.81],[5,5.36,2.34,.92],[5,3.37,-1.5,.81],[5,5.86,-2.38,.69],
  [9,-7.8,1.95],[9,-7.75,-1.25,.74],[9,7.68,1.93],[9,6.15,3.77],
  [9,4.8,5.18,.82],[9,2.75,5.75,.79],[9,.65,5.5,.72],
  [9,6.52,3.45,.48],[9,4.36,5.31,.44],[9,-7.44,-1.02,.43],
].map(([index,x,z,previewScale]) => ({index,...homeIsland.itemAt(x,z),previewScale}));

const path = [[-2.1,7.55],[-1.65,6.45],[-.75,5.45],[.35,4.36],[1.25,3.5],
  [1.93,2.63],[2.76,2.12],[3.53,1.83],[4.28,1.55]];
const pathEdge = (side) => path.map(([x,z],index) => {
  const [ax,az] = path[Math.max(0,index-1)];
  const [bx,bz] = path[Math.min(path.length-1,index+1)];
  const length = Math.hypot(bx-ax,bz-az);
  const halfWidth = index<4 ? .36 : .30;
  return [x-(bz-az)/length*halfWidth*side,0,z+(bx-ax)/length*halfWidth*side];
});
const sandPath = [...pathEdge(1),...pathEdge(-1).reverse()];

// Small, precomputed clusters follow the path and the edge of the grove.
for (const [i,[cx,cz]] of [[-5.8,2.9],[-3.6,4.75],[-2.25,5.8],[-.35,5.92],
  [.65,4.97],[1.4,2.78],[2.41,1.47],[3.26,.66],[4.95,1.72],
  [5.62,3.52],[4.18,4.78],[2.64,4.73],[6.94,.56],[-6.55,-1.77]].entries()) {
  for (let j=0;j<9;j++) {
    const angle = i*1.61+j*2.39996;
    const distance = .17*Math.sqrt(j);
    const x = cx+Math.cos(angle)*distance;
    const z = cz+Math.sin(angle)*distance;
    const h = .044+(j%4)*.014;
    const lean = Math.cos(angle)*.034;
    homeIsland.groundCover.push({
      vertices:[[x-.015,0,z],[x+.016,0,z],[x+lean,h,z+.018]],
      color:['#798c39','#8fa547','#a0b453'][j%3],
    });
    if (j%3!==0) continue;
    for (let petal=0;petal<5;petal++) {
      const a = angle+petal*Math.PI*2/5;
      const u = Math.cos(a), v = Math.sin(a);
      homeIsland.groundCover.push({
        vertices:[[x,.012,z],[x+u*.037-v*.016,.018,z+v*.037+u*.016],
          [x+u*.056,.020,z+v*.056],[x+u*.037+v*.016,.018,z+v*.037-u*.016]],
        color:i%3===0 ? '#f4dfca' : '#fff7dd',
      });
    }
    homeIsland.groundCover.push({vertices:homeIsland.ring(x,.023,z,.017,5,angle),color:'#f3c764'});
  }
}

homeIsland.drawGroundDetails = () => {
  homeIsland.flat(sandPath,'#f4d79c');
  for (const [x,z] of [[-1.83,6.86],[-1.58,6.36],[-1.23,5.98],[-.9,5.6],[-.53,5.23],
    [-.17,4.86],[.18,4.5],[.54,4.14]]) {
    homeIsland.box(x,.006,z,.38,.027,.21,['#e8d6a9','#bfab7d','#d0bf94']);
  }
  const deck = ['#edbd76','#a96e38','#976132','#c58b4c','#d89451'];
  homeIsland.flat([[-3.01,0,7.33],[-1.37,0,7.33],[-1.24,0,9.0],[-2.9,0,9.0]],'#487e7335');
  for (const x of [-2.79,-1.62]) homeIsland.box(x,0,8.18,.13,.18,1.68,deck);
  for (let i=0;i<8;i++) homeIsland.box(-2.2,.16,7.40+i*.215,1.55,.105,.205,deck);
  for (const x of [-2.89,-1.5]) for (const z of [7.45,8.86]) {
    homeIsland.box(x,0,z,.105,.43,.105,['#a77842','#79502a','#694527','#8e5d31']);
  }
};
homeIsland.invalidate();

let drag;
homeCanvas.addEventListener('pointerdown', (event) => {
  if (drag || event.button !== 0) return;
  homeCanvas.setPointerCapture(event.pointerId);
  drag = {id:event.pointerId,x:event.clientX,y:event.clientY};
});
homeCanvas.addEventListener('pointermove', (event) => {
  if (!drag || drag.id !== event.pointerId) return;
  homeIsland.rotate(event.clientX-drag.x,event.clientY-drag.y);
  drag.x = event.clientX;
  drag.y = event.clientY;
});
homeCanvas.addEventListener('lostpointercapture', (event) => {
  if (drag?.id === event.pointerId) drag = undefined;
});
homeCanvas.addEventListener('keydown', (event) => {
  const rotation = {ArrowLeft:[-12,0],ArrowRight:[12,0],ArrowUp:[0,-8],ArrowDown:[0,8]}[event.key];
  if (!rotation) return;
  event.preventDefault();
  homeIsland.rotate(...rotation);
});
