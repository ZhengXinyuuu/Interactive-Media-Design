const islandModelScales = [
  1, 1.04, .74, 1, 1, 1, .80, .68, .83, .80,
  .50, .52, .63, .49, .49, .85, .51, .49, .53, .59, 1.31,
];

class IslandMeshRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl', { alpha: true, antialias: true });
    const gl = this.gl;
    if (!gl) return;
    const program = gl.createProgram();
    const shaders = [
      [gl.VERTEX_SHADER, 'attribute vec3 position; attribute vec4 shade; varying vec4 color; void main() { gl_Position=vec4(position,1.0); color=shade; }'],
      [gl.FRAGMENT_SHADER, 'precision mediump float; varying vec4 color; void main() { gl_FragColor=color; }'],
    ];
    for (const [type, source] of shaders) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      this.gl = null;
      return;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    for (const [name, count, offset] of [['position',3,0],['shade',4,12]]) {
      const index = gl.getAttribLocation(program,name);
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index,count,gl.FLOAT,false,28,offset);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clearColor(0,0,0,0);
    this.colors = new Map();
  }

  paint(faces, width, height, pixelWidth, pixelHeight) {
    const gl = this.gl;
    if (!gl || gl.isContextLost()) return false;
    if (this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight) {
      this.canvas.width = pixelWidth;
      this.canvas.height = pixelHeight;
    }
    gl.viewport(0,0,pixelWidth,pixelHeight);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const opaque = [];
    const translucent = [];
    for (const face of faces) {
      (face.color.length === 9 ? translucent : opaque).push(face);
    }
    const draw = (batch) => {
      const vertices = [];
      for (const { points, color } of batch) {
        if (!this.colors.has(color)) {
          this.colors.set(color, [
            ...color.slice(1,7).match(/../g).map(value => parseInt(value,16)/255),
            color.length === 9 ? parseInt(color.slice(7),16)/255 : 1,
          ]);
        }
        const shade = this.colors.get(color);
        for (let i = 1; i < points.length - 1; i++) {
          for (const [x,y,depth] of [points[0],points[i],points[i+1]]) {
            vertices.push(x/width*2-1,1-y/height*2,-depth/28,...shade);
          }
        }
      }
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES,0,vertices.length/7);
    };
    gl.disable(gl.BLEND);
    draw(opaque);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    draw(translucent.sort((a,b)=>a.depth-b.depth));
    gl.depthMask(true);
    return true;
  }
}

class IslandView {
  constructor(canvas, models) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.yaw = -.22;
    this.tilt = .68;
    this.zoom = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.meshRenderer = new IslandMeshRenderer(models);
    models.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.invalidate();
    });
    models.addEventListener('webglcontextrestored', () => {
      this.meshRenderer = new IslandMeshRenderer(models);
      this.invalidate();
    });
    this.items = [];
    this.selectedItem = null;
    this.editableMeshes = [];
    this.shore = Array.from({ length: 52 }, (_, i) => {
      const angle = i / 52 * Math.PI * 2;
      const shape = 1 + .045 * Math.cos(3 * angle + .6) + .035 * Math.sin(5 * angle);
      return [10.3 * Math.cos(angle) * shape, 0, 7.7 * Math.sin(angle) * shape];
    });
    this.groundCover = this.makeGroundCover();
    this.observer = new ResizeObserver(() => this.invalidate());
    this.observer.observe(canvas);
  }

  invalidate() {
    if (!this.frame) this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.draw();
    });
  }

  rotate(dx, dy) {
    this.yaw = (this.yaw + dx * .009) % (Math.PI * 2);
    this.tilt = Math.max(.38, Math.min(1.14, this.tilt + dy * .006));
    this.invalidate();
  }

  zoomBy(delta, x = this.width / 2, y = this.height * .53) {
    const next = Math.max(.65, Math.min(2.2, this.zoom * Math.exp(-delta * .0017)));
    const ratio = next / this.zoom;
    this.offsetX = next > 1 ? this.offsetX + (x - this.width / 2 - this.offsetX) * (1 - ratio) : 0;
    this.offsetY = next > 1 ? this.offsetY + (y - this.height * .53 - this.offsetY) * (1 - ratio) : 0;
    this.zoom = next;
    this.invalidate();
  }

  resetZoom() {
    this.zoom = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.invalidate();
  }

  project([x, y, z], offsetX=0, offsetZ=0) {
    x += offsetX;
    z += offsetZ;
    if (this.modelTransform) {
      const {x:originX,z:originZ,scale,heightScale,cos,sin} = this.modelTransform;
      const dx = (x-originX)*scale;
      const dz = (z-originZ)*scale;
      x = originX+dx*cos+dz*sin;
      z = originZ+dz*cos-dx*sin;
      y *= heightScale;
    }
    const horizontal = x * this.cos - z * this.sin;
    const forward = x * this.sin + z * this.cos;
    return [
      this.width / 2 + this.offsetX + horizontal * this.scale,
      this.height * .53 + this.offsetY + (forward * this.pitchSin - y * this.pitchCos) * this.scale,
      forward * this.pitchCos + y * this.pitchSin,
    ];
  }

  groundAt(px, py) {
    const horizontal = (px - this.width / 2 - this.offsetX) / this.scale;
    const forward = (py - this.height * .53 - this.offsetY) / (this.scale * this.pitchSin);
    return [horizontal * this.cos + forward * this.sin, forward * this.cos - horizontal * this.sin];
  }

  onLand(x, z) {
    return (x / 9.35) ** 2 + (z / 6.85) ** 2 <= 1;
  }

  polygon(points, color) {
    const ctx = this.context;
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  flat(points, color) {
    this.polygon(points.map((point) => this.project(point)), color);
  }

  face(vertices, color, offsetX=0, offsetZ=0) {
    if (this.meshDraft) {
      this.meshDraft.push({vertices,color});
      return;
    }
    const points = vertices.map((point) => this.project(point,offsetX,offsetZ));
    this.faces.push({ points, depth: points.reduce((sum, point) => sum + point[2], 0) / points.length, color });
  }

  makeGroundCover() {
    const faces = [];
    const grass = [[-7.1,-1.3],[-5.9,-3.2],[-4.2,-4.5],[-2.5,-5.2],
      [.3,-5.6],[2.7,-4.8],[4.8,-3.75],[6.3,-2.5],[7.75,-.8],[7.45,1.25],
      [6.2,2.85],[3.9,4.35],[1.1,5.35],[-1.85,5.2],[-4.2,3.95],[-6.35,2.6],[-3.75,.8],[3.65,.7],
      [-7.45,.4],[-5.45,1.45],[-5.15,-.35],[-4.7,-2.3],[-2.65,-2.1],[-1.5,-3.9],[-.15,-1.25],
      [1.45,-2.75],[3.5,-2.45],[5.4,-.6],[6.45,.55],[5.25,2.35],[3.25,2.8],[1.55,3.95],[-.8,3.5],[-3.5,2.55]];
    const greens = ['#729632','#91ae41','#829f38'];
    for (const [i,[x,z]] of grass.entries()) {
      const tuftCount = 2 + i % 3 + (i%3 === 0 ? 1 : 0);
      for (let j = 0; j < tuftCount; j++) {
        const angle = i * 2.1 + j * 2.4;
        const px = x + Math.cos(angle) * .25 * j;
        const pz = z + Math.sin(angle) * .22 * j;
        for (let k = 0; k < 3; k++) {
          const a = angle+k*2.1;
          const dx = Math.cos(a);
          const dz = Math.sin(a);
          const height = (.105 + ((i+j+k)%4)*.024)*.8;
          faces.push({
            vertices:[[px-dz*.029,0,pz+dx*.029],[px+dz*.029,0,pz-dx*.029],[px+dx*.083,height,pz+dz*.083]],
            color:greens[k],
          });
        }
      }
    }
    const blooms = [[-6.45,-1.36],[-3.85,-3.85],[.8,-4.6],[5.6,-2.75],
      [6.35,1.65],[3.15,4.5],[-1.6,4.75],[-5.55,2.75],[-2.65,1.15],
      [-6.1,.55],[-4.55,-.55],[-2.1,-2.85],[2.75,-3.1],[4.35,-.15],[4.85,2.2],[.4,3.8],[-3.7,3.1]];
    for (const [i,[x,z]] of blooms.entries()) {
      for (let j = 0; j < 3; j++) {
        const angle = i + j * 2.4;
        const px = x + Math.cos(angle)*.32*j;
        const pz = z + Math.sin(angle)*.27*j;
        const height = (.17 + ((i+j)%3)*.03)*.5;
        faces.push(
          {vertices:[[px-.015,0,pz],[px+.015,0,pz],[px+.013,height,pz],[px-.013,height,pz]],color:'#6c9439'},
          {vertices:[[px,0,pz-.015],[px,0,pz+.015],[px,height,pz+.013],[px,height,pz-.013]],color:'#88a744'},
        );
        for (let k = 0; k < 5; k++) {
          const a = angle+k*Math.PI*2/5;
          const dx = Math.cos(a);
          const dz = Math.sin(a);
          faces.push({
            vertices:[[px,height,pz],
              [px+dx*.050-dz*.025,height+.017,pz+dz*.050+dx*.025],
              [px+dx*.079,height+.028,pz+dz*.079],
              [px+dx*.050+dz*.025,height+.016,pz+dz*.050-dx*.025]],
            color:k%2 ? '#fff2ce' : '#fffbe9',
          });
        }
        faces.push({vertices:this.ring(px,height+.018,pz,.028,6,angle),color:'#f5c75b'});
      }
    }
    const groundBlooms = [[-6.8,2.1],[-5.9,-2.8],[-5.2,3.3],[-4.2,1.9],
      [-3.1,-3.5],[-2.4,4.4],[-1.2,-4.7],[-.9,2.9],[.3,-2.2],
      [1.7,4.8],[2.6,1.7],[3.1,-4.1],[4.5,3.2],[5.2,-1.8],[6.7,.8],[7.1,-1.4],
      [-6.55,2.24],[-5.66,-2.94],[-3.28,-3.29],[-2.18,4.53],
      [1.41,4.69],[3.35,-3.98],[4.74,3.06],[6.46,.96]];
    for (const [i,[x,z]] of groundBlooms.entries()) {
      const size = .85+(i%4)*.12;
      for (let petal=0;petal<5;petal++) {
        const angle = i+petal*Math.PI*2/5;
        const u = Math.cos(angle), v = Math.sin(angle);
        faces.push({
          vertices:[[x+u*.012, .007, z+v*.012],
            [x+(u*.044-v*.019)*size,.012,z+(v*.044+u*.019)*size],
            [x+u*.064*size,.013,z+v*.064*size],
            [x+(u*.044+v*.019)*size,.012,z+(v*.044-u*.019)*size]],
          color: i%3===0 ? '#f5decc' : '#fff5da',
        });
      }
      faces.push({vertices:this.ring(x,.016,z,.020*size,6,i),color:'#efbf57'});
    }
    for (const {vertices} of faces) {
      for (const vertex of vertices) vertex[1] *= .75;
    }
    return faces;
  }

  ring(x, y, z, radius, sides, angle = 0) {
    return Array.from({ length: sides }, (_, i) => {
      const theta = angle + i * Math.PI * 2 / sides;
      return [x + radius * Math.cos(theta), y, z + radius * Math.sin(theta)];
    });
  }

  prism(x, z, bottom, height, lower, upper, palette, sides = 8, angle = .18) {
    const base = this.ring(x, bottom, z, lower, sides, angle);
    const top = this.ring(x, bottom + height, z, upper, sides, angle);
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      this.face([base[i], base[next], top[next], top[i]], palette[i % palette.length]);
    }
    if (upper > 0) this.face(top, palette[0]);
  }

  box(x, y, z, width, height, depth, colors) {
    const base = [[x-width/2,y,z-depth/2],[x+width/2,y,z-depth/2],[x+width/2,y,z+depth/2],[x-width/2,y,z+depth/2]];
    const top = base.map(([a, b, c]) => [a, b + height, c]);
    base.forEach((point, i) => {
      const next = (i + 1) % 4;
      this.face([point, base[next], top[next], top[i]], colors[(i + 1) % colors.length]);
    });
    this.face(top, colors[0]);
  }

  shadow(x, z, radius) {
    for (const [size, color] of [[1.12,'#596e2714'],[.94,'#52662324'],[.68,'#435a2630']]) {
      const cx = x + radius * .44 * size;
      const cz = z + radius * .28 * size;
      const ring = this.ring(cx, .003, cz, radius * size, 12);
      this.flat(ring.map(([a,y,b]) => [cx+(a-cx)*1.23,y,cz+(b-cz)*.87]),color);
    }
  }

  pine(x, z, size, low = false) {
    const h = low ? size * 1.02 : size * 1.25;
    const width = (low ? 1.06 : .77) * size;
    this.prism(x,z,0,.29*h,.085*h,.065*h,['#94734a','#725333'],5);
    const angle = (x * .19 + z * .12) % .5;
    const tiers = low
      ? [[.05,.44,.38,.21],[.32,.73,.32,.135],[.60,1.05,.237,0]]
      : [[.048,.41,.35,.160],[.30,.65,.282,.111],[.54,.87,.218,.068],[.76,1.09,.151,0]];
    const palettes = [
      ['#6e8b2a','#5b7922','#4a641d','#506d20','#719126','#84a034','#7d9a2d'],
      ['#89a332','#769229','#5e7a20','#638323','#8ba931','#9fba39','#8eab30'],
      ['#97af37','#7f9b2c','#668322','#6e8d26','#98b334','#acc441','#9bb637'],
      ['#a4bc3d','#88a230','#6f8b26','#79982a','#a4bf37','#bacd4d','#a8c13e'],
    ];
    const needlesInShade = ['#5e7926','#506b21','#435b1c','#49641e','#638028','#749132','#678727'];
    for (const [i, [bottom, top, lower, upper]] of tiers.entries()) {
      const hem = low ? .056 : .049;
      const sides = low ? 7 : 6;
      const edge = bottom+hem;
      const shoulder = low ? .30 : .24;
      const profile = [
        [bottom,lower*.73],[edge,lower],
        [edge+(top-edge)*shoulder,lower+(upper-lower)*shoulder+lower*(low ? .045 : .026)],
        [top,upper],
      ];
      const rings = profile.map(([height,radius],row) =>
        this.ring(x,height*h,z,radius*width,sides,angle).map(([px,y,pz],side) => {
          const variation = row===3 ? 0 : Math.sin(side*2.4+i*1.8);
          const spread = 1+variation*(low ? .034 : .023);
          return [x+(px-x)*spread,y+variation*h*(row===1 ? .009 : .004),z+(pz-z)*spread];
        }));
      for (let row=0;row<rings.length-1;row++) {
        const palette = row===0 ? needlesInShade : palettes[low && i===2 ? 3 : i];
        for (let side=0;side<sides;side++) {
          const next = (side+1)%sides;
          const a = rings[row][side], b = rings[row][next], c = rings[row+1][next], d = rings[row+1][side];
          const color = palette[side];
          if (row===2 && upper===0) this.face([a,b,c],color);
          else this.face([a,b,c,d],color);
        }
      }
    }
  }

  stone(x, z, size) {
    const footprint = [[.83,.06],[.50,.57],[-.13,.66],[-.68,.37],[-.83,-.12],[-.40,-.61],[.40,-.53]];
    const profiles = [
      [0,.72,.015,.02],
      [.27,1,0,.025],
      [.65,.83,.04,-.03],
      [.98,.54,.12,-.085],
    ];
    const rings = profiles.map(([height,width,dx,dz],row) => footprint.map(([px,pz],side) => {
      const tilt = row === 3 ? .18*px-.16*pz : row === 2 ? .075*Math.sin(side*1.9) : 0;
      return [x+(px*width+dx)*size,(height+tilt)*size,z+(pz*width+dz)*size];
    }));
    const palette = [
      ['#475661','#53616d','#5b6975','#65737e','#616e77','#4e5c68','#475460'],
      ['#526475','#607386','#6c7e8d','#82919b','#8997a0','#718290','#586a7c'],
      ['#607386','#728594','#82939f','#a0abb0','#aeb5b5','#8999a3','#6e8194'],
    ];
    for (let row=0;row<rings.length-1;row++) {
      const lower = rings[row];
      const upper = rings[row+1];
      for (let side=0;side<footprint.length;side++) {
        const next = (side+1)%footprint.length;
        this.face([lower[side],lower[next],upper[side]],palette[row][side]);
        this.face([lower[next],upper[next],upper[side]],palette[row][row === 2 ? next : side]);
      }
    }
    const top = rings.at(-1);
    const ridge = [x+.11*size,1.03*size,z-.12*size];
    for (let i=0;i<top.length;i++) {
      this.face([top[i],top[(i+1)%top.length],ridge],i>=2 && i<=4 ? '#aab5bc' : '#8699aa');
    }
  }

  fruitTree(x,z,size) {
    const bark = ['#90704a','#745738','#684d34','#805c38','#9b7647','#856444'];
    this.prism(x,z,0,size*.12,size*.109,size*.103,bark,6,.1);
    this.prism(x,z,size*.12,size*.60,size*.103,size*.088,bark,6,.1);

    const clusters = [
      {dx:0,dz:-.07,bottom:.66,radius:.59,height:.80,angle:.16,fruit:[[3,1],[2,3],[2,5],[1,6]]},
      {dx:-.29,dz:.10,bottom:.50,radius:.44,height:.54,angle:.30,fruit:[[1,2],[2,3],[1,4]]},
      {dx:.31,dz:.17,bottom:.52,radius:.44,height:.53,angle:.06,fruit:[[2,0],[1,1],[2,2],[1,6]]},
    ];
    for (const cluster of clusters) {
      const cx = x+cluster.dx*size;
      const cz = z+cluster.dz*size;
      const rings = this.treeCrown(cx,cz,cluster.bottom*size,size,cluster.radius,cluster.height,cluster.angle);
      for (const [row,side] of cluster.fruit) {
        const next = (side+1)%rings[row].length;
        const a = rings[row-1][next];
        const b = rings[row][next];
        const c = rings[row][side];
        const center = a.map((value,i) => value*.22+b[i]*.31+c[i]*.47);
        const radius = size*(.077+((side+row)%3)*.006);
        this.embeddedFruit(center,a,b,c,[center[0]-cx,0,center[2]-cz],radius);
      }
    }
  }

  embeddedFruit(center,a,b,c,outward,radius) {
    const unit = (vector) => {
      const length = Math.hypot(...vector);
      return vector.map(value => value/length);
    };
    const cross = ([x,y,z],[u,v,w]) => [y*w-z*v,z*u-x*w,x*v-y*u];
    const tangent = unit(b.map((value,i) => value-a[i]));
    let normal = unit(cross(tangent,c.map((value,i) => value-a[i])));
    if (normal.reduce((sum,value,i) => sum+value*outward[i],0) < 0) normal = normal.map(value => -value);
    const across = cross(normal,tangent);
    const orange = ['#ffb932','#ef9823','#d57319','#e2871d','#f4aa27','#ffc54a'];
    const rings = [[1,-.04],[.88,.42],[.5,.8]].map(([width,depth]) =>
      Array.from({length:6},(_,i) => {
        const angle = i*Math.PI/3;
        return center.map((value,axis) => value+radius*(
          (tangent[axis]*Math.cos(angle)+across[axis]*Math.sin(angle))*width+normal[axis]*depth));
      }));
    for (let row=0;row<rings.length-1;row++) {
      for (let side=0;side<6;side++) {
        const next = (side+1)%6;
        this.face([rings[row][side],rings[row][next],rings[row+1][next],rings[row+1][side]],orange[(side+row)%6]);
      }
    }
    this.face(rings.at(-1),'#ffba39');
  }

  forkedTree(x,z,size) {
    const bark = ['#a27b4a','#805e3b','#705135','#8c673e','#b28b57','#95724a'];
    const branchPaths = [
      [[.055,0,0,.114],[.055,.29,0,.102],[.025,.45,.01,.098],[-.12,.63,.005,.084],[-.20,.96,-.05,.056]],
      [[.045,.32,.005,.087],[.18,.49,.03,.081],[.35,.65,.10,.067],[.48,.76,.14,.049]],
    ];
    for (const path of branchPaths) {
      const rings = path.map(([dx,y,dz,radius]) =>
        this.ring(x+dx*size,y*size,z+dz*size,radius*size,6,.12));
      for (let row = 0; row < rings.length-1; row++) {
        rings[row].forEach((point,i) => {
          const next = (i+1)%6;
          this.face([point,rings[row][next],rings[row+1][next],rings[row+1][i]],bark[i]);
        });
      }
    }

    const foliage = [
      ['#6d8129','#657726','#6b7e26','#819631','#91a737','#7c922e','#71852a'],
      ['#849932','#778b2c','#7f942d','#a7b83a','#aabd42','#91a634','#81962d'],
      ['#9eae3b','#879b32','#99ad36','#c7d54b','#c4d345','#a7ba3c','#95a633'],
      ['#b4c445','#a3b539','#b0c140','#d3de51','#c9d747','#b7c844','#a8b93b'],
    ];
    const crowns = [[-.235,-.06,.765,.62,.79,.10],[.50,.15,.585,.43,.49,.38]];
    for (const [dx,dz,bottom,radius,height,angle] of crowns) {
      const contours = [[0,.53,0],[.21,.94,0],[.47,1,.12],[.80,.68,.06],[1,.30,-.04]];
      const rings = contours.map(([rise,width,twist],row) =>
        this.ring(0,0,0,1,7,angle+twist).map(([cx,,cz],i) => {
          const facet = 1+Math.sin(i*2.1+angle*3+row*.3)*.105;
          return [x+(dx+cx*radius*width*facet-.065*rise)*size,
            (bottom+rise*height+Math.sin(i*2.5+row)*.046)*size,
            z+(dz+cz*radius*width*facet*.83)*size];
        }));
      for (let row = 0; row < rings.length-1; row++) {
        const lower = rings[row];
        const upper = rings[row+1];
        lower.forEach((point,i) => {
          const next = (i+1)%lower.length;
          this.face([point,lower[next],upper[i]],foliage[row][i]);
          this.face([lower[next],upper[next],upper[i]],foliage[row][row%2 ? next : i]);
        });
      }
      this.face(rings.at(-1),'#c8d64c');
    }
  }

  treeCrown(x,z,bottom,size,radius,height,angle) {
    const rings = [[0,.47,.04],[.29,1,0],[.64,.905,.18],[.9,.60,.08],[1,.32,-.05]]
      .map(([rise,width,turn],row) =>
        this.ring(x+rise*.04*size,bottom+rise*height*size,z,radius*width*size,7,angle+turn)
          .map(([a,b,c],i) => {
            const profile = 1+Math.sin(i*2.4+angle)*.085;
            return [x+(a-x)*profile,b+Math.sin(i*3+row)*.039*size,z+(c-z)*profile];
          }));
    const colors = [
      ['#728829','#647a24','#5c7022','#76882b','#8ca037','#788e2e','#6b8227'],
      ['#879d35','#6d8429','#6b8129','#829730','#a0b53a','#91a732','#7c932e'],
      ['#9eaf3c','#819631','#829a31','#a3b43a','#b6c643','#a9bb3e','#92a532'],
      ['#aab941','#93a836','#a4b73a','#bfcc48','#c7d450','#afc342','#a1b33a'],
    ];
    for (const [row, upper] of rings.slice(1).entries()) {
      const lower = rings[row];
      lower.forEach((point,i) => {
        const next = (i+1)%7;
        this.face([point,lower[next],upper[i]],colors[row][i]);
        this.face([lower[next],upper[next],upper[i]],colors[row][(i+1)%7]);
      });
    }
    this.face(rings.at(-1),'#c3d04c');
    return rings;
  }

  roundTree(x,z,size) {
    const bark = ['#8e6c45','#73563a','#674932','#795636','#a17b4d','#957249'];
    this.prism(x,z,0,.11*size,.106*size,.096*size,bark,6,.12);
    this.prism(x,z,.11*size,.59*size,.096*size,.082*size,bark,6,.12);

    // The widest band sits below the crown's high shoulder, with two uneven side lobes.
    const profiles = [
      { y:.52, radii:[.31,.34,.34,.36,.35,.29,.29,.30], lift:[.04,.01,0,-.01,.03,.04,.02,.05] },
      { y:.71, radii:[.62,.56,.56,.64,.62,.49,.47,.56], lift:[.02,0,-.03,.01,-.02,.05,.07,.04] },
      { y:.96, radii:[.67,.59,.52,.65,.59,.52,.53,.62], lift:[.02,.03,0,.07,.03,.02,.03,.04] },
      { y:1.18, radii:[.45,.48,.48,.51,.51,.46,.45,.46], lift:[-.06,-.02,.02,-.03,.01,.02,.04,-.03] },
      { y:1.43, radii:[.29,.34,.32,.31,.36,.34,.32,.31], lift:[.01,-.02,-.03,.02,.03,.05,.04,.03] },
      { y:1.53, radii:[.11,.16,.15,.13,.16,.17,.14,.11], lift:[0,-.015,-.027,-.015,.012,.017,.007,-.01] },
    ];
    const bands = [
      ['#687d25','#607522','#5b6d20','#718628','#788d2d','#6c8228','#647824','#637824'],
      ['#788e2e','#71872b','#70812a','#8da036','#90a43a','#7e9230','#73892b','#7e9231'],
      ['#8fa237','#81952e','#90a132','#b5c447','#b2c341','#9aaf37','#83962e','#8d9f36'],
      ['#a6b63d','#8da133','#a8b83d','#ccda4d','#c4d342','#b9c541','#99ac36','#9cae39'],
      ['#b6c445','#a7b840','#bfcf49','#d4df55','#c9d64b','#c2cf46','#b1c044','#a8b63c'],
    ];
    const rings = profiles.map(({y,radii,lift},row) => radii.map((radius,i) => {
      const angle = .18+i*Math.PI/4+(row === 3 ? .13 : row === 4 ? .08 : 0);
      const drift = row > 2 ? -.065 : .025;
      return [x+(Math.cos(angle)*radius+drift)*size,(y+lift[i])*size,z+Math.sin(angle)*radius*.90*size];
    }));
    for (let row=0;row<bands.length;row++) {
      const lower = rings[row];
      const upper = rings[row+1];
      lower.forEach((vertex,i) => {
        const next = (i+1)%lower.length;
        const color = bands[row][i];
        this.face([vertex,lower[next],upper[i]],color);
        this.face([lower[next],upper[next],upper[i]],row%2 === 0 ? color : bands[row][next]);
      });
    }
    this.face(rings.at(-1),'#c0ce46');
  }

  flowers(x, z, size) {
    const blades = [
      [-.14,.03,-.57,.00,.48,.12],[-.20,.02,-.48,-.17,.59,.095],[-.10,.03,-.32,.30,.38,.107],
      [.14,.01,.58,.07,.46,.12],[.21,-.06,.46,-.25,.62,.105],[.12,.11,.41,.34,.41,.103],
      [.05,-.04,.10,-.30,.56,.10],[-.06,.02,-.08,.34,.32,.09],
    ];
    for (const [ax,az,tx,tz,height,width] of blades) {
      const angle = Math.atan2(tz-az,tx-ax);
      const wx = Math.sin(angle)*width;
      const wz = -Math.cos(angle)*width;
      const mx = ax+(tx-ax)*.5;
      const mz = az+(tz-az)*.5;
      const base = [x+ax*size,0,z+az*size];
      const tip = [x+tx*size,height*size,z+tz*size];
      const rib = [x+mx*size,height*.58*size,z+mz*size];
      const left = [x+(mx+wx)*size,height*.36*size,z+(mz+wz)*size];
      const right = [x+(mx-wx)*size,height*.36*size,z+(mz-wz)*size];
      this.face([base,left,rib],'#78913e');
      this.face([left,tip,rib],'#93a846');
      this.face([base,rib,right],'#577436');
      this.face([rib,tip,right],'#6e8b39');
    }
    const heads = [
      [-.08,-.16,1.08,.195,.05,.2],[-.43,.05,.79,.183,-.30,.48],
      [.43,.055,.77,.18,.28,.05],[.025,.32,.51,.17,.06,.43],
    ];
    for (const [dx,dz,height,radius,yaw,turn] of heads) {
      const px = x+dx*size;
      const pz = z+dz*size;
      const base = this.ring(x+dx*size*.26,.02*size,z+dz*size*.16,.024*size,4);
      const top = this.ring(px,height*size,pz,.017*size,4);
      for (let i=0;i<4;i++) {
        const next = (i+1)%4;
        this.face([base[i],base[next],top[next],top[i]],i%2 ? '#65813c' : '#88a347');
      }
      const sin = Math.sin(yaw);
      const cos = Math.cos(yaw);
      const at = (u,v,depth) => [
        px+(u*cos-v*.69*sin+depth*.724*sin)*size,
        (height+v*.724+depth*.69)*size,
        pz+(-u*sin-v*.69*cos+depth*.724*cos)*size,
      ];
      for (let i=0;i<5;i++) {
        const angle = turn+i*Math.PI*2/5;
        const petal = [[.18,-.15],[.51,-.37],[.87,-.34],[1.04,-.11],[.95,.23],[.63,.39],[.22,.20]];
        const layer = (scale,depth) => petal.map(([a,b]) =>
          at((a*Math.cos(angle)-b*Math.sin(angle))*radius*scale,
             (a*Math.sin(angle)+b*Math.cos(angle))*radius*scale,depth*radius));
        const lower = layer(1,-.07);
        const surface = layer(.94,.11);
        this.face(lower,'#e5ddc5');
        this.face(surface,i%2 ? '#fff8e1' : '#fffcf1');
        for (let side=0;side<petal.length;side++) {
          const next = (side+1)%petal.length;
          this.face([lower[side],lower[next],surface[next],surface[side]],side%2 ? '#d9d2b9' : '#e9dfc7');
        }
      }
      const center = (width,depth) => Array.from({length:8},(_,i) => {
        const angle = turn+i*Math.PI/4;
        return at(Math.cos(angle)*width*radius,Math.sin(angle)*width*radius,depth*radius);
      });
      const rim = center(.31,.12);
      const gold = center(.23,.28);
      for (let i=0;i<8;i++) {
        const next = (i+1)%8;
        this.face([rim[i],rim[next],gold[next],gold[i]],i%2 ? '#efb31e' : '#f8c62a');
      }
      this.face(gold,'#ffd747');
    }
  }

  fern(x,z,size) {
    const fronds = [
      [.16,.75,.68,.17,.29,.25], [1.1,.46,.53,.15,.17,.19], [2.77,.79,.56,.16,.30,.26],
      [3.43,.75,.74,.17,.18,.23], [4.92,.38,1.01,.19,.03,.13], [5.70,.57,.76,.155,.16,.19],
      [.66,.60,.60,.155,.22,.22], [1.96,.52,.49,.155,.19,.24], [4.10,.57,.81,.152,.18,.19],
    ];
    for (const [angle,reach,rise,width,drop,baseSpread] of fronds) {
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      const point = (t,side,lift = 0) => {
        const distance = .035+baseSpread*(1-t)**2+reach*t**1.5;
        const height = .004+(.023+rise)*Math.sin(t*Math.PI/2)-drop*t**3;
        return [x+(dx*distance-dz*side)*size,(height+lift)*size,z+(dz*distance+dx*side)*size];
      };
      const breadth = (t) => width*Math.sin(Math.PI*t)**.73*(1.09-t*.23)+.052*(1-t)**4;
      const sections = 7;
      for (let i=0;i<sections;i++) {
        const t = i/sections;
        const end = (i+1)/sections;
        const spine = point(t,0,.015);
        const nextSpine = point(end,0,.015);
        for (const side of [-1,1]) {
          const shoulder = t+(end-t)*.40;
          const tooth = t+(end-t)*.76;
          const root = point(t,side*breadth(t)*.56);
          const outer = point(shoulder,side*breadth(shoulder));
          const tip = point(tooth,side*breadth(tooth)*.90,-.024);
          const notch = point(end,side*breadth(end)*.56);
          this.face([spine,root,outer,tip],side < 0 ? '#9caf45' : '#728e34');
          this.face([spine,tip,notch,nextSpine],side < 0 ? '#8ea23d' : '#638130');
        }
      }
    }
  }

  grassTuft(x,z,size) {
    const leaves = [
      [-.065,-.02,-.12,-.10,.71,.094], [.01,-.06,.11,-.12,.79,.105],
      [.075,-.025,.33,-.074,.61,.091], [-.09,.008,-.32,.035,.54,.114],
      [.10,.055,.43,.099,.40,.098], [-.085,.058,-.42,.123,.36,.096],
      [-.015,.078,.025,.13,.57,.102],
    ];
    const light = ['#9aae3e','#a7ba43','#93a63a','#a4b745','#a9be4a','#98ae3b','#91a83b'];
    const shade = ['#66832d','#718b30','#647f2d','#789433','#789233','#6f8a2e','#59752b'];
    for (const [i,[baseX,baseZ,tipX,tipZ,height,width]] of leaves.entries()) {
      const dx = tipX-baseX;
      const dz = tipZ-baseZ;
      const angle = Math.atan2(dz,dx);
      const sideX = -Math.sin(angle);
      const sideZ = Math.cos(angle);
      const profiles = [[0,.31],[.36,.91],[.63,.68],[1,0]];
      const rings = profiles.map(([t,breadth]) => {
        const bend = t**1.47;
        const cx = x+(baseX+dx*bend)*size;
        const cy = t*height*size;
        const cz = z+(baseZ+dz*bend)*size;
        const wx = sideX*width*breadth*size;
        const wz = sideZ*width*breadth*size;
        return [[cx-wx,cy,cz-wz],
          [cx+Math.cos(angle)*.033*breadth*size,cy+.018*breadth*size,cz+Math.sin(angle)*.033*breadth*size],
          [cx+wx,cy,cz+wz]];
      });
      for (let row=0;row<rings.length-1;row++) {
        const [left,rib,right] = rings[row];
        const [upperLeft,upperRib,upperRight] = rings[row+1];
        this.face([left,upperLeft,upperRib,rib],light[i]);
        this.face([rib,upperRib,upperRight,right],shade[i]);
      }
    }
  }

  shrub(x,z,size) {
    const clusters = [
      [-.07,-.14,.30,.60,.20], [.23,-.13,.22,.43,.43], [-.31,.01,.20,.37,.15],
      [.36,.105,.176,.29,.52], [-.18,.24,.185,.255,.13], [.11,.19,.26,.415,.35],
    ];
    const colors = [
      ['#647a2c','#5b7028','#556a27','#657b2b','#7c9134','#71872e'],
      ['#849933','#6e8530','#657a2c','#7f9534','#a0b542','#96ab3c'],
      ['#acbf44','#91a73b','#819737','#99ad3e','#bacd50','#b4c646'],
    ];
    for (const [dx,dz,width,height,angle] of clusters) {
      const outline = [.95,1,.91,1.02,.98,.92];
      const shape = [[.012,.61],[.28,1],[.76,.79],[1,.39]];
      const rings = shape.map(([y,radius]) =>
        this.ring(0,0,0,radius*width,6,angle).map(([px,,pz],i) =>
          [x+(dx+px*outline[i])*size,y*height*size,z+(dz+pz*outline[i]*.91)*size]));
      for (let row=0;row<rings.length-1;row++) {
        for (let i=0;i<outline.length;i++) {
          const next = (i+1)%outline.length;
          this.face([rings[row][i],rings[row][next],rings[row+1][next],rings[row+1][i]],colors[row][i]);
        }
      }
      this.face(rings.at(-1),'#b2c449');
    }
  }

  mailbox(x,z) {
    const wood = ['#c39561','#93653d','#ad7a49','#b98553'];
    this.prism(x,z-.055,0,.66,.118,.107,wood,6,.18);
    this.box(x,.60,z,.22,.11,.62,wood);
    const brace = [[.24,.61],[.31,.61],[.022,.31],[-.024,.35]];
    for (const side of [-1,1]) {
      this.face(brace.map(([dz,y]) => [x+side*.048,y,z+dz]),side>0 ? '#a57146' : '#bb8656');
    }
    for (let i=0;i<brace.length;i++) {
      const [a,b] = brace[i];
      const [c,d] = brace[(i+1)%brace.length];
      this.face([[x-.048,b,z+a],[x+.048,b,z+a],[x+.048,d,z+c],[x-.048,d,z+c]],'#93643e');
    }

    const outline = [[-.30,0],[.30,0],[.30,.226],[.268,.317],[.202,.389],[.108,.44],
      [0,.457],[-.108,.44],[-.202,.389],[-.268,.317],[-.30,.226]];
    const section = (depth,scale=1) => outline.map(([dx,y]) => [x+dx*scale,.70+y*scale+(1-scale)*.20,z+depth]);
    const back = section(-.355);
    const front = section(.355);
    const bevel = section(.379,.93);
    const seam = section(.381,.846);
    const door = section(.383,.805);
    const panels = ['#637050','#677655','#768462','#84916d','#9aa37d','#adb58b',
      '#aeb68d','#a2ae82','#96a27a','#87956d','#788660'];
    for (let i=0;i<outline.length;i++) {
      const next = (i+1)%outline.length;
      this.face([back[i],back[next],front[next],front[i]],panels[i]);
      this.face([front[i],front[next],bevel[next],bevel[i]],'#a1ab81');
      this.face([bevel[i],bevel[next],seam[next],seam[i]],i%2 ? '#8b996f' : '#a3ae84');
      this.face([seam[i],seam[next],door[next],door[i]],'#59664b');
    }
    this.face(back,'#798665');
    this.face(door,'#909e74');
    this.box(x,.87,z+.406,.20,.060,.062,['#e5bb86','#b18255','#c4996a']);
    this.box(x,.686,z,.623,.033,.725,['#9ca780','#71805c','#87966d']);

    const flag = [[-.01,.81],[.055,.82],[.01,1.202],[-.183,1.202],[-.174,1.095],[-.045,1.095]];
    const flagInner = flag.map(([dz,y]) => [x+.305,y,z+dz]);
    const flagOuter = flag.map(([dz,y]) => [x+.337,y,z+dz]);
    for (const indices of [[0,1,2,5],[5,2,3,4]]) {
      this.face(indices.map(i=>flagOuter[i]),'#bd5744');
      this.face(indices.map(i=>flagInner[i]),'#9e4839');
    }
    for (let i=0;i<flag.length;i++) {
      const next = (i+1)%flag.length;
      this.face([flagInner[i],flagInner[next],flagOuter[next],flagOuter[i]],i%2 ? '#d37159' : '#ac4b3b');
    }
    const pivot = Array.from({length:6},(_,i) => {
      const angle = i*Math.PI/3;
      return [x+.347,.846+Math.cos(angle)*.034,z+.008+Math.sin(angle)*.034];
    });
    this.face(pivot,'#d6ad78');
  }

  bench(x,z) {
    const frame = ['#bc8857','#855636','#9a6641','#ad754b'];
    const plank = ['#e1ae72','#aa743f','#c68b51','#cb9358'];
    const edge = ['#c89562','#9b6842','#ae7950','#b98156'];
    const span = (left,right,colors) => {
      this.face(left,colors[1]);
      this.face(right,colors[2]);
      for (let i=0;i<left.length;i++) {
        const next = (i+1)%left.length;
        this.face([left[i],left[next],right[next],right[i]],colors[i%colors.length]);
      }
    };

    for (const side of [-1,1]) {
      const sx = x+side*.61;
      this.box(sx,0,z+.29,.124,.52,.132,frame);
      const post = [[-.41,0],[-.28,0],[-.34,.54],[-.41,.99],[-.45,1.025],[-.54,.99],[-.46,.51]];
      const postProfile = (dx) => post.map(([depth,height]) => [sx+dx,height,z+depth]);
      span(postProfile(-.063),postProfile(.063),frame);
      this.box(sx,.30,z-.02,.115,.10,.64,frame);
      const arm = [[-.43,.56],[.306,.56],[.373,.586],[.373,.637],[.304,.66],[-.43,.66]];
      const armProfile = (dx) => arm.map(([depth,height])=>[sx+dx,height,z+depth]);
      span(armProfile(-.081),armProfile(.081),edge);
      for (const [height,depth] of [[.33,.29],[.34,-.34],[.61,-.39]]) {
        const bolt = Array.from({length:6},(_,i) => {
          const angle = i*Math.PI/3;
          return [sx+side*.073,height+Math.cos(angle)*.021,z+depth+Math.sin(angle)*.021];
        });
        this.face(bolt,'#696d59');
      }
    }

    for (let i=0;i<4;i++) {
      const depth = -.28+i*.179;
      this.box(x,.337,z+depth,1.16,.066,.164,plank);
      this.box(x,.403,z+depth+.052,1.13,.009,.041,['#e7b57a','#be8751','#d49d60']);
    }
    for (let i=0;i<4;i++) {
      const y = .455+i*.124;
      const depth = -.315-i*.020;
      const crossSection = [[depth-.05,y],[depth+.018,y],[depth+.006,y+.107],[depth-.062,y+.107]];
      const profile = (dx) => crossSection.map(([dz,height])=>[x+dx,height,z+dz]);
      span(profile(-.55),profile(.55),['#bc8348','#cc955b','#e2a96b','#a87143']);
    }
    this.box(x,.266,z+.16,1.23,.076,.099,frame);
  }

  benchShadow(x,z) {
    const ctx = this.context;
    const cast = (dx,y,dz) => this.project([x+dx+y*.55,0,z+dz+y*.36]);
    const shapes = [
      [[-.59,.37,-.36],[.59,.37,-.36],[.59,.37,.35],[-.59,.37,.35]],
      [[-.55,.45,-.33],[.55,.45,-.33],[.55,.95,-.45],[-.55,.95,-.45]],
    ];
    for (const dx of [-.61,.61]) {
      shapes.push(
        [[dx-.066,0,.29],[dx+.066,0,.29],[dx+.066,.63,.29],[dx-.066,.63,.29]],
        [[dx-.068,0,-.34],[dx+.068,0,-.34],[dx+.068,1,-.45],[dx-.068,1,-.45]],
      );
    }
    ctx.save();
    ctx.beginPath();
    for (const shape of shapes) {
      const points = shape.map(point => cast(...point));
      const area = points.reduce((sum,[px,py],i) => {
        const [nx,ny] = points[(i+1)%points.length];
        return sum+px*ny-nx*py;
      },0);
      if (area<0) points.reverse();
      points.forEach(([px,py],i) => i ? ctx.lineTo(px,py) : ctx.moveTo(px,py));
      ctx.closePath();
    }
    ctx.fillStyle = '#45582931';
    ctx.shadowColor = '#50622f45';
    ctx.shadowBlur = 2.5;
    ctx.fill();
    ctx.restore();
    for (const dx of [-.61,.61]) {
      for (const dz of [-.34,.29]) {
        this.flat(this.ring(x+dx,.003,z+dz,.092,9),'#43562b39');
      }
    }
  }

  streetLamp(x,z) {
    const wood = ['#c28b54','#8d5a37','#a97045','#b7804d'];
    const bronze = ['#c5ab68','#8c794b','#a08c58','#b5a061'];
    const red = ['#e1745e','#a94338','#bf5345','#d65f50'];
    const amber = ['#fff0a1','#ffbd37','#ffcb55','#ffdc72'];
    const postX = x-.23;
    const lampX = x+.237;
    const square = Math.PI/4;
    this.prism(postX,z,0,.09,.164,.158,wood,8);
    this.prism(postX,z,.09,.16,.131,.111,wood,6);
    this.prism(postX,z,.25,.086,.153,.128,wood,8);
    this.prism(postX,z,.336,1.24,.098,.086,wood,6);
    this.prism(postX,z,1.55,.09,.128,.128,wood,4,square);
    this.prism(postX,z,1.64,.108,.128,0,wood,4,square);
    this.box(x+.015,1.385,z,.66,.126,.17,wood);

    const brace = [[-.19,1.105],[-.19,1.23],[.048,1.40],[.178,1.40]];
    const braces = [-.042,.042].map(dz=>brace.map(([dx,y])=>[x+dx,y,z+dz]));
    this.face(braces[0],wood[2]);
    this.face(braces[1],wood[0]);
    for (let i=0;i<brace.length;i++) {
      const next = (i+1)%brace.length;
      this.face([braces[0][i],braces[0][next],braces[1][next],braces[1][i]],wood[1]);
    }
    this.box(lampX,1.365,z,.072,.159,.188,bronze);
    const loop = (radius) => Array.from({length:8},(_,i)=>{
      const angle = i*Math.PI/4;
      return [lampX+Math.cos(angle)*radius,1.311+Math.sin(angle)*radius,z+.018];
    });
    const outer = loop(.056);
    const inner = loop(.032);
    for (let i=0;i<outer.length;i++) {
      const next = (i+1)%outer.length;
      this.face([outer[i],outer[next],inner[next],inner[i]],bronze[i%bronze.length]);
    }
    this.box(lampX,1.222,z,.052,.060,.055,bronze);

    this.prism(lampX,z,.779,.051,.081,.154,wood,4,square);
    this.prism(lampX,z,.83,.037,.162,.175,wood,4,square);
    this.prism(lampX,z,.866,.272,.144,.177,amber,4,square);
    this.prism(lampX,z,.987,.031,.166,.169,wood,4,square);
    const lower = this.ring(lampX,.85,z,.142,4,square);
    const upper = this.ring(lampX,1.145,z,.175,4,square);
    lower.forEach(([px,y,pz],i) => {
      const [ux,uy,uz] = upper[i];
      const a = this.ring(px,y,pz,.025,4,square);
      const b = this.ring(ux,uy,uz,.027,4,square);
      for (let side=0;side<4;side++) {
        const next = (side+1)%4;
        this.face([a[side],a[next],b[next],b[side]],wood[side]);
      }
    });
    this.prism(lampX,z,1.137,.039,.213,.218,red,4,square);
    this.prism(lampX,z,1.176,.084,.218,.102,red,4,square);
    this.prism(lampX,z,1.26,.022,.104,.084,red,6);
  }

  lanternString(x,z) {
    const wood = ['#d2a168','#9a6742','#ac784a','#ba8754'];
    const hemp = ['#dcc08a','#efd19b','#cfa972','#b58c55','#ccaa73'];
    const caps = ['#b88e58','#80613c','#9d7549','#c29960'];
    const rope = (points,radius,colors) => {
      const rings = points.map(([px,py,pz],i) => {
        const from = points[Math.max(0,i-1)];
        const to = points[Math.min(points.length-1,i+1)];
        const tangent = to.map((value,axis)=>value-from[axis]);
        const length = Math.hypot(...tangent);
        const [tx,ty,tz] = tangent.map(value=>value/length);
        const horizontal = Math.hypot(tx,tz);
        const side = horizontal > .05 ? [-tz/horizontal,0,tx/horizontal] : [0,0,1];
        const up = [ty*side[2]-tz*side[1],tz*side[0]-tx*side[2],tx*side[1]-ty*side[0]];
        return Array.from({length:5},(_,j) => {
          const angle = j*Math.PI*2/5+i*.23;
          const cos = Math.cos(angle)*radius;
          const sin = Math.sin(angle)*radius;
          return [px+side[0]*cos+up[0]*sin,py+side[1]*cos+up[1]*sin,pz+side[2]*cos+up[2]*sin];
        });
      });
      for(let i=0;i<rings.length-1;i++) {
        for(let side=0;side<5;side++) {
          const next = (side+1)%5;
          this.face([rings[i][side],rings[i][next],rings[i+1][next],rings[i+1][side]],colors[(side+i)%colors.length]);
        }
      }
    };

    const halfSpan = .71;
    const ropeHeight = (dx) => .96+.235*(dx/halfSpan)**2;
    for (const side of [-1,1]) {
      const post = x+side*halfSpan;
      this.prism(post,z,0,1.28,.075,.066,wood,6,.21);
      this.prism(post,z,1.28,.055,.066,.036,wood,6,.21);
      const wrap = Array.from({length:15},(_,i) => {
        const angle = side*i*Math.PI/3;
        return [post+Math.cos(angle)*.076,1.137+i*.0047,z+Math.sin(angle)*.076];
      });
      rope(wrap,.018,hemp);
    }
    rope(Array.from({length:17},(_,i) => {
      const dx = -halfSpan+i*(halfSpan*2/16);
      return [x+dx,ropeHeight(dx),z];
    }),.019,hemp);

    const lanterns = [
      [-.40,.143,['#ffd2a0','#f2a36f','#df8860','#e99864','#ffc08e','#ffdab0','#ffcb97','#f4ae7a']],
      [0,.157,['#ffe19a','#f1aa49','#df8c32','#efa843','#ffd16b','#ffe79f','#ffdb80','#fac05f']],
      [.40,.143,['#ffc6b5','#ed9687','#d87971','#e68a7e','#f8ac9e','#ffccbb','#ffbbaa','#f2a091']],
    ];
    for (const [dx,radius,colors] of lanterns) {
      const px = x+dx;
      const y = ropeHeight(dx);
      rope([[px,y-.069,z-.025],[px,y-.012,z-.026],[px,y+.017,z],
        [px,y-.014,z+.029],[px,y-.073,z+.023]],.014,caps);
      this.prism(px,z,y-.107,.039,radius*.48,radius*.48,caps,8);
      this.prism(px,z,y-.188,.081,radius*.88,radius*.48,colors,8);
      this.prism(px,z,y-.274,.086,radius,radius*.88,colors,8);
      this.prism(px,z,y-.362,.088,radius*.78,radius,colors,8);
      this.prism(px,z,y-.382,.020,radius*.46,radius*.78,colors,8);
      this.prism(px,z,y-.408,.026,radius*.43,radius*.47,caps,8);
    }
  }

  woodenFence(x,z) {
    const bark = ['#a86d45','#8f5b39','#835236','#9a603e','#b47a50','#c28759','#b2784e','#aa7046'];
    const endGrain = ['#dca56c','#b67d50','#c7925d','#e4ac73'];
    for (const side of [-1,1]) {
      const px = x+side*.57;
      const height = side < 0 ? .86 : .96;
      const rings = [
        this.ring(px,0,z,.12,8,.22),
        this.ring(px, height*.53,z-.012,.134,8,.22),
        this.ring(px+.012,height-.06,z,.145,8,.22),
        this.ring(px+.015,height,z,.111,8,.22),
      ];
      for (let row=0;row<rings.length-1;row++) {
        for (let i=0;i<8;i++) {
          const next = (i+1)%8;
          const lower = rings[row];
          const upper = rings[row+1];
          this.face([lower[i],lower[next],upper[next],upper[i]],row === 2 ? endGrain[i%4] : bark[(i+row)%8]);
        }
      }
      this.face(rings.at(-1),'#e9ae73');
      const grain = (i,offset) => {
        const angle = i*Math.PI/3+side*.3;
        const radius = .017+i*.0055+offset;
        return [px+.015+Math.cos(angle)*radius,height+.002,z+Math.sin(angle)*radius];
      };
      for (let i=0;i<13;i++) {
        this.face([grain(i,0),grain(i+1,0),grain(i+1,.010),grain(i,.010)],'#ce9258');
      }
    }

    const beamColors = ['#b5784b','#a46c43','#915d3d','#ad754c','#be8757','#e5ab6e','#d99d64','#c18756'];
    const section = [[-.064,-.034],[-.050,-.067],[.039,-.067],[.062,-.040],
      [.065,.041],[.039,.066],[-.037,.068],[-.061,.042]];
    for (const base of [.26,.56]) {
      const spans = [[-.53,0,0],[-.28,.024,.025],[.05,-.008,.045],[.31,.012,.064],[.53,0,.083]];
      const rings = spans.map(([dx,dz,rise],i) => section.map(([depth,height]) =>
        [x+dx,base+rise+height*(i === 2 ? .9 : 1),z+dz+depth]));
      for (let row=0;row<rings.length-1;row++) {
        for (let i=0;i<section.length;i++) {
          const next = (i+1)%section.length;
          const a = rings[row][i];
          const b = rings[row][next];
          const c = rings[row+1][next];
          const d = rings[row+1][i];
          this.face([a,b,d],beamColors[i]);
          this.face([b,c,d],beamColors[(i+(row%2 && i>3 ? 1 : 0))%beamColors.length]);
        }
      }
    }

    for (const [dx,dz] of [[-.65,.14],[.62,.12]]) {
      const root = [x+dx,.005,z+dz];
      for (let i=0;i<3;i++) {
        const angle = i*1.9+dx;
        const [u,v] = [Math.cos(angle),Math.sin(angle)];
        const tip = [root[0]+u*.19,.10+i*.02,root[2]+v*.19];
        const ridge = [root[0]+u*.08,.084,root[2]+v*.08];
        const left = [ridge[0]-v*.058,.055,ridge[2]+u*.058];
        const right = [ridge[0]+v*.058,.055,ridge[2]-u*.058];
        this.face([root,left,tip,ridge],'#8ea34a');
        this.face([root,ridge,tip,right],'#6e8939');
      }
    }
    for (let i=0;i<5;i++) {
      const angle = i*Math.PI*2/5;
      this.prism(x-.64+Math.cos(angle)*.039,z+.18+Math.sin(angle)*.039,.09,.014,.029,.025,['#fff6d8','#ead8aa'],5);
    }
    this.prism(x-.64,z+.18,.104,.018,.026,.020,['#f8ce5e','#e3ab42'],6);
  }

  decoration(index, x, z, rockSize = .6) {
    switch (index) {
      case 0: this.pine(x,z,2.58); break;
      case 1: this.pine(x,z,1.83,true); break;
      case 2: this.flowers(x,z,.43); break;
      case 3: this.forkedTree(x,z,1.52); break;
      case 4: this.fruitTree(x,z,1.40); break;
      case 5: this.roundTree(x,z,1.39); break;
      case 6: this.fern(x,z,.45); break;
      case 7: this.grassTuft(x,z,.82); break;
      case 8: this.shrub(x,z,1.2); break;
      case 9: this.stone(x,z,rockSize*.82); break;
      case 10: this.mailbox(x,z); break;
      case 11: this.bench(x,z); break;
      case 12: this.streetLamp(x,z); break;
      case 13: this.woodenFence(x,z); break;
      case 14: this.lanternString(x,z); break;
      case 15: this.placeStaticMesh(this.houseLevel > 1 ? this.smallHouse : this.basicHouse,x,z); break;
      case 16: this.placeStaticMesh(this.readingCornerLevel === 2 ? this.smallLibrary : this.readingCorner,x,z); break;
      case 17: this.placeStaticMesh(this.marketStallLevel === 2 ? this.marketStall : this.marketCart,x,z); break;
      case 18: this.placeStaticMesh(this.swingLevel === 2 ? this.swing : this.singleSwing,x,z); break;
      case 19: this.placeStaticMesh(this.tentLevel === 2 ? this.tent : this.singleTent,x,z); break;
      case 20: this.placeStaticMesh(this.lookoutLevel === 2 ? this.lighthouse : this.lookout,x,z); break;
    }
  }

  gable(x,y,z,width,depth,rise,colors) {
    const left = x-width/2;
    const right = x+width/2;
    const back = z-depth/2;
    const front = z+depth/2;
    const frontPeak = [x,y+rise,front];
    const backPeak = [x,y+rise,back];
    this.face([[left,y,front],[right,y,front],frontPeak],colors[0]);
    this.face([[left,y,back],[right,y,back],backPeak],colors[1]);
    this.face([[left,y,front],frontPeak,backPeak,[left,y,back]],colors[2]);
    this.face([frontPeak,[right,y,front],[right,y,back],backPeak],colors[3]);
  }

  placeStaticMesh(build,x,z) {
    this.staticMeshes ??= new Map();
    if (!this.staticMeshes.has(build)) {
      this.meshDraft = [];
      try {
        build.call(this,0,0);
        this.staticMeshes.set(build,this.meshDraft);
      } finally {
        this.meshDraft = null;
      }
    }
    for (const {vertices,color} of this.staticMeshes.get(build)) this.face(vertices,color,x,z);
  }

  thickHouseRoof(x,y,z,width,depth,rise,thickness) {
    for (const side of [-1,1]) {
      const edge = x+side*width/2;
      const front = z+depth/2;
      const back = z-depth/2;
      const cut = thickness*.73;
      const up = [[x,y+rise,front],[edge,y,front],[edge,y,back],[x,y+rise,back]];
      const bevel = up.map(([px,py,pz])=>[px-side*.023,py-cut,pz]);
      const underside = up.map(([px,py,pz])=>[px-side*.040,py-thickness,pz]);
      this.face(up,side < 0 ? '#ec7457' : '#db6149');
      this.face([up[0],up[1],bevel[1],bevel[0]],side < 0 ? '#f27859' : '#e0644a');
      this.face([up[2],up[3],bevel[3],bevel[2]],'#bd503d');
      this.face([up[1],up[2],bevel[2],bevel[1]],side < 0 ? '#cb573f' : '#b34736');
      this.face([bevel[0],bevel[1],underside[1],underside[0]],'#9f4837');
      this.face([bevel[2],bevel[3],underside[3],underside[2]],'#924134');
      this.face([bevel[1],bevel[2],underside[2],underside[1]],'#863b2f');
      this.face(underside,'#79503a');
    }
  }

  basicHouse(x,z) {
    const plaster = ['#ffda91','#bd904e','#d3a15c','#dca858','#f7c575'];
    const timber = ['#d99a64','#905637','#74432d','#8f5233','#a7653f'];
    const trim = ['#e2a773','#9e5c39','#784329','#985937','#b8774d'];
    const doorWood = ['#a26948','#67402c','#69402b','#7e4c33','#8a543a'];
    const doorBoards = ['#9c6141','#905639','#a06443'];
    this.box(x,.055,z,1.54,1.10,1.42,plaster);
    this.box(x,0,z,1.60,.14,1.46,timber);
    for (const dx of [-.753,.753]) for (const dz of [-.696,.696]) {
      this.box(x+dx,.125,z+dz,.108,1.075,.107,timber);
      this.box(x+dx,0,z+dz,.141,.149,.139,timber);
      this.box(x+dx,1.09,z+dz,.132,.15,.13,timber);
    }
    for (const dz of [-.711,.711]) {
      this.face([[x-.77,1.15,z+dz],[x+.77,1.15,z+dz],[x,1.94,z+dz]],
        dz>0 ? '#f8cc80' : '#d6a25c');
      this.box(x,1.11,z+dz,1.53,.106,.055,timber);
    }

    const roofColors = [
      ['#fc826b','#f77d65','#f47a63'],
      ['#ef6d58','#ee705b','#e96a56'],
    ];
    for (const [i,side] of [-1,1].entries()) {
      const outer = (t,dz) => [x+side*(.04+.88*t),1.995-.867*t,z+dz];
      const inner = (t,dz) => [x+side*(.025+.847*t),1.887-.834*t,z+dz];
      const front = .85;
      const back = -.85;
      const cuts = [back,-.289,-.281,.281,.289,front];
      const finishes = [roofColors[i][0],'#d9654e',roofColors[i][1],'#d9634c',roofColors[i][2]];
      for (let j=0;j<finishes.length;j++) {
        const start = cuts[j];
        const end = cuts[j+1];
        this.face([outer(0,start),outer(0,end),outer(1,end),outer(1,start)],finishes[j]);
      }
      this.face([outer(1,back),outer(1,front),inner(1,front),inner(1,back)],'#b34e3c');
      for (const dz of [front,back]) {
        this.face([outer(0,dz),outer(1,dz),inner(1,dz),inner(0,dz)],dz>0 ? '#de654b' : '#bc523e');
      }
      this.face([inner(0,back),inner(0,front),inner(1,front),inner(1,back)],'#984a37');
    }
    this.face([[x-.04,1.995,z-.85],[x+.04,1.995,z-.85],
      [x+.04,1.995,z+.85],[x-.04,1.995,z+.85]],'#f67e63');
    this.face([[x-.025,1.887,z-.85],[x+.025,1.887,z-.85],
      [x+.025,1.887,z+.85],[x-.025,1.887,z+.85]],'#984a37');
    for (const dz of [-.85,.85]) {
      this.face([[x-.04,1.995,z+dz],[x+.04,1.995,z+dz],
        [x+.025,1.887,z+dz],[x-.025,1.887,z+dz]],dz>0 ? '#de654b' : '#bc523e');
    }
    this.box(x+.39,1.59,z-.42,.245,.481,.23,plaster);
    this.box(x+.39,2.071,z-.42,.30,.102,.283,timber);

    const doorX = x-.35;
    this.box(doorX,.09,z+.727,.388,.748,.046,doorWood);
    for (const [i,dx] of [-.119,0,.119].entries()) {
      this.box(doorX+dx,.12,z+.754,.11,.672,.018,[...doorWood.slice(0,4),doorBoards[i]]);
    }
    for (const dx of [-.202,.202]) this.box(doorX+dx,.066,z+.752,.082,.737,.113,trim);
    this.box(doorX,.798,z+.767,.51,.111,.12,trim);
    this.box(doorX,.073,z+.788,.35,.049,.068,trim);
    const knob = this.ring(0,0,0,.039,7,.18)
      .map(([dx,,dy]) => [doorX+.106+dx,.425+dy,z+.801]);
    this.face(knob,'#dbab73');

    const windowFrame = (side,offset) => {
      const part = (u,y,width,height,depth,stand,colors) => {
        if (side) this.box(x+.77+stand,y,z+offset+u,depth,height,width,colors);
        else this.box(x+offset+u,y,z+.71+stand,width,height,depth,colors);
      };
      const glass = ['#798c9b','#435563','#354654','#526879','#637b8d'];
      part(0,.388,.386,.375,.018,.010,['#755035','#63432f']);
      part(0,.40,.343,.355,.023,.016,glass);
      for (const dx of [-.177,.177]) part(dx,.384,.049,.383,.050,.041,trim);
      part(0,.384,.029,.383,.036,.035,trim);
      part(0,.555,.343,.029,.036,.035,trim);
      for (const y of [.359,.751]) part(0,y,.437,.063,.084,.048,trim);
    };
    windowFrame(false,.308);
    windowFrame(true,-.023);
  }

  smallHouse(x,z) {
    const plaster = ['#ffd38c','#ba8a4b','#ca9b56','#dcaa60','#f4bd70'];
    const oak = ['#cb925f','#805035','#6f432d','#8f5736','#aa7048'];
    const stone = ['#d6c4a7','#86745f','#958169','#a59176','#bba68a'];
    const red = ['#f38564','#b34736','#d75d45','#e1694c'];
    this.box(x,.015,z,1.83,.18,1.56,stone);
    for (let i=0;i<6;i++) {
      const dx = -.76+i*.304;
      this.box(x+dx,0,z+.755,.298,.184,.125,i%2 ? stone : ['#c7b696','#9a8970','#a7977d']);
    }
    for (const side of [-1,1]) {
      for (let i=0;i<4;i++) this.box(x+side*.91,.009,z-.55+i*.364,.09,.169,.354,stone);
    }
    this.box(x,.19,z,1.70,1.10,1.40,plaster);
    for (const side of [-1,1]) {
      for (const depth of [-.665,.665]) this.box(x+side*.803,.19,z+depth,.13,1.11,.14,oak);
    }
    this.box(x,1.205,z,1.83,.106,1.47,oak);
    this.gable(x,1.30,z,1.80,1.55,.708,['#f3c17c','#c99450','#b95f44','#9f4937']);
    this.thickHouseRoof(x,1.357,z,2.14,1.88,.79,.145);
    this.face([[x-.80,1.205,z+.702],[x+.80,1.205,z+.702],
      [x+.80,1.121,z+.702],[x-.80,1.154,z+.702]],'#bf8b4f');
    for (const side of [-1,1]) {
      this.face([[x+side*.852,1.205,z-.66],[x+side*.852,1.205,z+.66],
        [x+side*.852,1.12,z+.66],[x+side*.852,1.09,z-.66]],side>0 ? '#ae793f' : '#bc8a4e');
    }

    for (const side of [-1,1]) {
      const roofColors = side < 0
        ? ['#f58465','#fb8b6b','#ef7659','#f78262','#ee785b']
        : ['#dc684f','#e37155','#d76149','#e06c53','#d4624b'];
      const at = (slope,depth,lift) => [x+side*slope,2.147-.79*slope/1.07+lift,z+depth];
      for (let row=0;row<4;row++) {
        const a = row*.252+.023;
        const b = a+.25;
        for (let col=0;col<5;col++) {
          const p = -.87+col*.348+(row%2 ? .025 : 0);
          const q = Math.min(.927,p+.334);
          const tint = roofColors[(row*3+col)%roofColors.length];
          const upperP = at(a,p+.008,.026);
          const upperQ = at(a,q-.008,.026);
          const lowerP = at(b,p+.012,.055);
          const lowerQ = at(b,q-.012,.055);
          this.face([upperP,upperQ,lowerQ,lowerP],tint);
          this.face([lowerP,lowerQ,at(b+.011,q,-.003),at(b+.011,p,-.003)],side<0 ? '#bd5842' : '#9f4635');
          this.face([upperP,lowerP,at(b+.011,p,-.003),at(a,p,.001)],side<0 ? '#e1855f' : '#b95a46');
        }
      }
    }
    this.box(x,2.134,z,.205,.094,1.90,['#f88b69','#bc513e','#e5684c','#ed7757']);
    const timber = (a,b,width) => {
      const [ax,ay] = a;
      const [bx,by] = b;
      const length = Math.hypot(bx-ax,by-ay);
      const nx = -(by-ay)/length*width*.5;
      const ny = (bx-ax)/length*width*.5;
      this.face([[x+ax+nx,ay+ny,z+.784],[x+bx+nx,by+ny,z+.784],
        [x+bx-nx,by-ny,z+.784],[x+ax-nx,ay-ny,z+.784]],'#9f6940');
    };
    timber([0,2.07],[0,1.49],.092);
    timber([-.53,1.71],[-.32,1.31],.088);
    timber([.53,1.71],[.32,1.31],.088);

    const window = (dx,y,dz,side=false) => {
      const board = (horizontal,vertical,depth,width,height,thickness,colors) => {
        if (side) this.box(x+dx+depth,y+vertical,z+dz+horizontal,thickness,height,width,colors);
        else this.box(x+dx+horizontal,y+vertical,z+dz+depth,width,height,thickness,colors);
      };
      board(.012,-.041,-.004,.365,.385,.016,['#b4834b','#a17142']);
      board(0,0,0,.34,.38,.074,oak);
      board(0,.044,.046,.253,.268,.029,['#fff2b1','#e4a85c','#f0b975','#ffd78b','#ffe8a3']);
      board(0,.273,.060,.253,.039,.002,['#edbd72','#edbd72']);
      board(0,.041,.064,.035,.275,.023,oak);
      board(0,.162,.064,.256,.037,.023,oak);
      board(0,-.025,.035,.385,.052,.105,oak);
      board(0,.343,.035,.382,.052,.105,oak);
    };
    window(-.56,.46,.713);
    window(.56,.46,.713);
    window(0,1.52,.787);
    window(.856,.49,.16,true);

    this.box(x,.18,z+.721,.43,.74,.086,oak);
    for (let i=0;i<4;i++) this.box(x-.133+i*.088,.19,z+.774,.085,.654,.044,i%2 ? oak : ['#a76f45','#875431','#9b6240']);
    this.prism(x-.11,z+.809,.435,.042,.040,.036,['#ebbc6e','#b6864b','#d5a460'],6);
    this.box(x,0,z+.98,.58,.084,.37,stone);
    this.box(x,.083,z+.928,.51,.097,.27,stone);
    for (const side of [-1,1]) this.box(x+side*.248,.74,z+.817,.09,.19,.15,oak);
    this.gable(x,.907,z+.85,.66,.365,.207,['#9d603b','#865237','#bf6249','#a6543e']);
    this.thickHouseRoof(x,.955,z+.866,.79,.45,.231,.098);

    const chimneyX = x+.48;
    const chimneyZ = z-.30;
    for (let row=0;row<4;row++) {
      this.box(chimneyX,1.73+row*.107,chimneyZ,.265-row*.004,.102,.251,row%2 ? stone : ['#c8b49a','#a08d76','#b6a18a']);
    }
    this.box(chimneyX,2.139,chimneyZ,.22,.012,.22,['#69483c','#69483c']);
    for (const side of [-1,1]) {
      this.box(chimneyX+side*.137,2.145,chimneyZ,.068,.097,.340,red);
      this.box(chimneyX,2.145,chimneyZ+side*.137,.208,.097,.068,red);
    }
  }

  readingCorner(x,z) {
    const frame = ['#c98450','#a36238','#b47143','#905330'];
    const shelf = ['#e7a55e','#b7743b','#ce8b48','#a36334'];
    const floor = ['#cf8c55','#a8673d','#bf7948','#985a36'];
    const ring = (left,right,y,front,back) => [
      [x+left,y,z+front],[x+right,y,z+front],
      [x+right,y,z+back],[x+left,y,z+back],
    ];
    const sides = (lower,upper,colors) => {
      for (let i=0;i<4;i++) {
        const next = (i+1)%4;
        this.face([lower[i],lower[next],upper[next],upper[i]],colors[i]);
      }
    };

    // The raised platform is open below, with visible gaps between its planks.
    for (const side of [-1,1]) {
      for (const depth of [-.47,.47]) {
        this.box(x+side*.72,0,z+depth,.16,.13,.18,frame);
        this.box(x+side*.72,.21,z+depth,.15,1.37,.15,frame);
      }
      this.box(x+side*.72,.079,z,.14,.08,1.06,frame);
      const brace = (dx,y) => [x+side*dx,y,z+.548];
      this.face([brace(.649,1.20),brace(.649,1.35),brace(.42,1.58),brace(.28,1.58)],'#d08a50');
      this.face([brace(.28,1.58),brace(.649,1.20),[x+side*.649,1.20,z+.475],[x+side*.28,1.58,z+.475]],'#a36436');
      const peg = [x+side*.71,1.31,z+.549];
      const pegFace = Array.from({length: 6}, (_,i) => {
        const angle = i*Math.PI/3;
        return [peg[0]+Math.cos(angle)*.018,peg[1]+Math.sin(angle)*.018,peg[2]];
      });
      this.face(pegFace,'#b77746');
    }
    for (let i=0;i<4;i++) {
      const center = x+(i-1.5)*.411;
      const joint = i%2 ? .055 : -.125;
      const back = -.615;
      const front = .615;
      for (const [start,end] of [[back,joint-.004],[joint+.004,front]]) {
        this.box(center,.095,z+(start+end)/2,.402,.125,end-start,floor);
      }
      this.face([[center-.12,.221,z+.48],[center-.025,.221,z+.35],
        [center+.095,.221,z+.30],[center+.035,.221,z+.38]],'#d4915a');
    }
    this.box(x,1.55,z+.47,1.66,.10,.15,frame);
    this.box(x,1.55,z-.47,1.66,.10,.15,frame);

    // Four thick, bevelled roof boards, with a slight fall towards the front.
    const roof = (left,right,y,front,back) => ring(left,right,y,front,back)
      .map(([px,py,pz]) => [px,py-(pz-z)*.093,pz]);
    for (let i=0;i<4;i++) {
      const left = -.945+i*.475;
      const right = left+.474;
      const underside = roof(left,right,1.594,.655,-.64);
      const top = roof(left+.016,right-.016,1.744,.607,-.594);
      sides(underside,top,['#819061','#64764d','#718057','#879665']);
      this.face(underside,'#566047');
      this.face(top,['#a0ad7a','#9da976','#a1ad79','#9ba775'][i]);
      const edge = roof(left+.018,right-.018,1.745,.606,.584);
      this.face(edge,'#a6b281');
    }

    for (const dx of [-.461,.461]) this.box(x+dx,.22,z-.295,.10,.95,.34,shelf);
    this.box(x,.435,z-.295,.83,.083,.32,shelf);
    this.box(x,1.002,z-.295,.83,.089,.32,shelf);
    this.box(x,.50,z-.442,.83,.50,.041,['#ac6e41','#855034','#945b39']);
    const books = [
      [-.305,.131,.386,.00,'#9aa578','#65724c'],
      [-.139,.139,.380,.00,'#f3ab51','#ba7734'],
      [.027,.138,.369,.00,'#ed7557','#bc4e3a'],
      [.257,.133,.346,-.08,'#cb624d','#963f33'],
    ];
    for (const [dx,width,height,lean,spine,edge] of books) {
      const left = dx-width/2;
      const right = dx+width/2;
      const bottom = ring(left,right,.518,-.127,-.386);
      const top = ring(left+lean,right+lean,.518+height,-.127,-.386)
        .map(([px,y,pz]) => [px,y-(px-x-dx-lean)*lean*2.3,pz]);
      sides(bottom,top,[spine,edge,edge,spine]);
      this.face(top,edge);
      const pages = top.map((point,i) => [
        point[0]+(i===0||i===3 ? .014 : -.014),
        point[1]+.001,
        point[2]+(i<2 ? -.030 : .018),
      ]);
      this.face(pages,'#f3d8a8');
      const pageLine = (front,back,t) => front.map((coordinate,axis) =>
        coordinate+(back[axis]-coordinate)*t+(axis===1 ? .001 : 0));
      for (const offset of [.27,.53,.76]) {
        this.face([pageLine(pages[0],pages[3],offset),pageLine(pages[1],pages[2],offset),
          pageLine(pages[1],pages[2],offset+.026),pageLine(pages[0],pages[3],offset+.026)],'#dcc397');
      }
    }

    const cushion = (width,depth,y) => {
      const cut = .067;
      return [[-width+cut,depth],[width-cut,depth],[width,depth-cut],
        [width,-depth+cut],[width-cut,-depth],[-width+cut,-depth],
        [-width,-depth+cut],[-width,depth-cut]].map(([dx,dz]) => [x-.09+dx,y,z+.263+dz]);
    };
    const cushionBase = cushion(.36,.245,.222);
    const seam = cushion(.395,.278,.283);
    const piping = cushion(.394,.277,.275);
    const crown = cushion(.335,.216,.372);
    for (let i=0;i<8;i++) {
      const next = (i+1)%8;
      this.face([cushionBase[i],cushionBase[next],piping[next],piping[i]],i<4 ? '#c45842' : '#cf6149');
      this.face([piping[i],piping[next],seam[next],seam[i]],'#e26c52');
      this.face([seam[i],seam[next],crown[next],crown[i]],i<4 ? '#ed7459' : '#f38266');
    }
    this.face(crown,'#fa8568');
    this.face([crown[5],crown[6],[x-.15,.373,z+.27],crown[4]],'#f6886c');
  }

  smallLibrary(x,z) {
    const plaster = ['#fff0d3','#c6af8d','#d0bd9f','#e3cfb0','#f7e0bc'];
    const wood = ['#dfa46d','#855334','#75482d','#a96b42','#c78751'];
    const sage = ['#b8bd9c','#58634d','#647056','#798567','#9aa484'];
    const interior = ['#805a3b','#47301f','#533923','#67452d','#62432a'];
    const floor = ['#bc8957','#795036','#926344','#9b6943','#a87448'];
    const roof = ['#607468','#52675c','#687b6e','#4d6157','#5a6e62'];
    const front = .66;
    const back = -.62;

    for (let i=0;i<6;i++) this.box(x+(i-2.5)*.278,0,z,.274,.097,1.36,floor);
    this.box(x,.095,z+back,1.67,1.13,.075,plaster);
    // Wall boards and corner timbers frame an actual open front.
    for (const side of [-1,1]) {
      for (let i=0;i<6;i++) {
        const dz = (i-2.5)*.209;
        const windowBoard = side===1 && i>=2 && i<=4;
        const width = .205;
        if (windowBoard) {
          this.box(x+side*.822,.095,z+dz,.075,.337,width,plaster);
          this.box(x+side*.822,.918,z+dz,.075,.31,width,plaster);
        } else {
          this.box(x+side*.822,.095,z+dz,.075,1.133,width,plaster);
        }
      }
      this.box(x+side*.831,.026,z,.105,.113,1.37,sage);
      for (const dz of [back,front]) {
        this.box(x+side*.822,.104,z+dz,.144,1.12,.126,wood);
        this.box(x+side*.822,0,z+dz,.173,.152,.17,sage);
      }
    }
    this.box(x-.364,.025,z+.685,.823,.104,.095,sage);
    for (let i=0;i<5;i++) {
      const dx = -.695+i*.169;
      const board = i%2 ? '#f0d8b4' : '#f8e2bf';
      this.box(x+dx,.13,z+.669,.163,.323,.027,[...plaster.slice(0,4),board]);
    }
    this.box(x,.092,z-.532,1.45,1.078,.048,interior);
    const books = [
      ['#9ca475','#454d34','#53613b','#657549','#707e51'],
      ['#db8b6a','#773b2d','#834334','#a6523d','#ba664d'],
      ['#ead2a6','#987553','#a68965','#b79970','#d2b48b'],
      ['#b2b08a','#657047','#5e6942','#798451','#939968'],
      ['#e69a73','#8d4935','#9e503b','#b16248','#cd7958'],
    ];
    for (let row=0;row<3;row++) {
      const y = .286+row*.282;
      this.box(x,y,z-.284,1.45,.048,.32,wood);
      for (let col=0;col<12;col++) {
        const dx = (col-5.5)*.112;
        const height = .166+((col*3+row*2)%5)*.014;
        const palette = books[(col+row*2)%books.length];
        this.box(x+dx,y+.048,z-.265,.073+(col%3)*.009,height,.174,palette);
        const pageY = y+.049+height;
        this.face([[x+dx-.027,pageY,z-.337],[x+dx+.027,pageY,z-.337],
          [x+dx+.027,pageY,z-.195],[x+dx-.027,pageY,z-.195]],'#dfc8a5');
      }
    }

    this.box(x-.36,.439,z+.70,.88,.075,.128,sage);
    this.box(x-.36,1.114,z+.70,.89,.065,.111,sage);
    for (const dx of [-.778,-.493,-.223,.049]) this.box(x+dx,.49,z+.70,.044,.638,.071,sage);
    this.box(x-.362,.80,z+.704,.835,.037,.068,sage);
    this.face([[x-.758,.509,z+.732],[x+.027,.509,z+.732],
      [x+.027,1.11,z+.732],[x-.758,1.11,z+.732]],'#bbcca212');

    for (const dx of [.075,.672]) this.box(x+dx,.058,z+.70,.092,1.13,.112,sage);
    this.box(x+.375,1.116,z+.70,.69,.092,.118,sage);
    this.box(x+.372,0,z+.758,.50,.067,.24,wood);
    for (const y of [.42,.918]) this.box(x+.865,y,z+.115,.088,.05,.57,sage);
    for (const dz of [-.148,.115,.377]) this.box(x+.874,.448,z+dz,.053,.48,.045,sage);
    this.box(x+.878,.669,z+.115,.055,.038,.50,sage);
    this.face([[x+.89,.45,z-.122],[x+.89,.45,z+.355],[x+.89,.92,z+.355],[x+.89,.92,z-.122]],'#aabf9e28');

    // Door pieces share a hinge transform so the doorway remains visibly open.
    const door = ['#fa9a79','#a14936','#ac503b','#dd7157','#ed8164'];
    const doorPanel = ['#df785c','#974734','#a34c37','#ba5d46','#cf684f'];
    const firstDoorFace = this.meshDraft.length;
    for (const u of [.036,.382]) this.box(u,.08,0,.072,1.01,.062,door);
    for (const [y,h] of [[.08,.083],[.464,.075],[1.015,.075]]) this.box(.209,y,0,.418,h,.064,door);
    this.box(.209,.148,-.018,.294,.326,.035,doorPanel);
    for (const u of [.151,.265]) this.box(u,.539,0,.026,.483,.046,door);
    this.box(.209,.768,0,.282,.034,.047,door);
    this.box(.355,.459,.048,.063,.063,.05,['#827e60','#554d36','#70674a']);
    for (const y of [.19,.48,.91]) this.box(.016,y,.026,.03,.085,.025,interior);
    const swingAngle = .94;
    const cos = Math.cos(swingAngle), sin = Math.sin(swingAngle);
    for (const face of this.meshDraft.slice(firstDoorFace)) {
      face.vertices = face.vertices.map(([u,y,d]) => [x+.646-u*cos+d*sin,y,z+.748+u*sin+d*cos]);
    }

    const roofPoint = (side,t,dz,height=0) => [x+side*t*.972,1.99-t*.745+height,z+dz];
    for (const side of [-1,1]) {
      const p = (t,dz,h) => roofPoint(side,t,dz,h);
      const ends = [-.755,.785];
      this.face([p(0,ends[0]),p(0,ends[1]),p(1,ends[1]),p(1,ends[0])],'#39483e');
      for (let row=0;row<4;row++) for (let col=0;col<3;col++) {
        const a = ends[0]+col*.514;
        const b = Math.min(ends[1],a+.510);
        const high = row*.25;
        const low = Math.min(1,(row+1)*.25+.014);
        this.face([p(high,a,.057),p(high,b,.057),p(low,b,.034),p(low,a,.034)],roof[(row+col+Number(side>0))%roof.length]);
        this.face([p(low,a,.034),p(low,b,.034),p(low,b,.008),p(low,a,.008)],'#405046');
        for (const dz of [a,b]) this.face([p(high,dz,.057),p(low,dz,.034),p(low,dz),p(high,dz)],'#4b5e51');
      }
      for (const dz of ends) {
        this.face([p(0,dz),p(1,dz),p(1,dz,-.024),p(0,dz,-.024)],'#4c594a');
        this.face([p(0,dz,-.024),p(1,dz,-.024),p(1,dz,-.105),p(0,dz,-.105)],
          dz>0 ? wood[4] : wood[1]);
      }
    }
    this.box(x,2.009,z+.015,.138,.069,1.602,roof);
    this.box(x,1.16,z+.689,1.73,.095,.123,wood);
    this.face([[x-.836,1.247,z+.692],[x+.836,1.247,z+.692],[x,1.94,z+.692]],'#f0d9b5');
    this.face([[x-.836,1.247,z-.665],[x+.836,1.247,z-.665],[x,1.94,z-.665]],'#d2b998');
    this.box(x,1.247,z+.711,.101,.584,.065,wood);
    for (const side of [-1,1]) {
      const g = (dx,y) => [x+side*dx,y,z+.752];
      this.face([g(.047,1.24),g(.147,1.24),g(.509,1.60),g(.434,1.661)],wood[0]);
      this.face([g(.755,1.12),g(.804,1.23),g(.641,1.23),g(.651,1.169)],wood[2]);
    }
  }

  marketCart(x,z) {
    const wood = ['#ce935f','#a36a42','#915735','#b77b50','#a56840'];
    const honey = ['#e5ac70','#b37846','#9a6036','#c78c55','#b17544'];
    const frame = ['#bb8156','#98623e','#794b32','#a46b44','#a76e47'];
    for (const side of [-1,1]) {
      this.box(x+side*.70,0,z+.40,.145,.75,.15,frame);
      this.box(x+side*.70,.19,z-.37,.135,.56,.14,frame);
      this.box(x+side*.70,.20,z+.02,.12,.105,.83,frame);
      this.box(x+side*.69,.76,z-.20,.132,1.02,.14,wood);
      this.box(x+side*.59,.675,z-.73,.104,.105,.71,frame);
      const brace = [[.626,1.16],[.626,1.30],[.36,1.58],[.29,1.53]];
      const front = brace.map(([dx,y]) => [x+side*dx,y,z-.125]);
      const back = brace.map(([dx,y]) => [x+side*dx,y,z-.233]);
      this.face(front,'#bd8552');
      this.face(back,'#a36c43');
      for (let i=0;i<4;i++) {
        const next = (i+1)%4;
        this.face([front[i],front[next],back[next],back[i]],frame[i]);
      }
    }
    this.box(x,.20,z+.40,1.34,.105,.12,wood);
    for (let i=0;i<3;i++) this.box(x,.655,z+(i-1)*.327,1.68,.141,.319,wood);
    this.box(x,.67,z-1.09,1.43,.12,.15,honey);
    this.box(x,1.73,z-.20,1.89,.128,.16,wood);
    for (const dx of [-.73,-.67,.67,.73]) {
      this.box(x+dx,1.714,z-.20,.037,.165,.194,honey);
    }

    const stripeEdges = [-.77,-.59,-.22,.19,.56,.77];
    for (let i=0;i<stripeEdges.length-1;i++) {
      const left = stripeEdges[i];
      const right = stripeEdges[i+1];
      const mid = (left+right)/2;
      const [top,fold,edge,lining] = i%2
        ? ['#f5e3c0','#dfc39c','#e8caa3','#c6a783']
        : ['#ef7b64','#cb5d4c','#d96451','#ad493d'];
      const at = (dx,y,dz) => [x+dx,y,z+dz];
      this.face([at(left,1.865,-.278),at(right,1.865,-.278),at(right,1.865,-.137),at(left,1.865,-.137)],top);
      this.face([at(left,1.865,-.137),at(right,1.865,-.137),at(right,1.754,-.08),at(left,1.754,-.08)],fold);
      this.face([at(left,1.754,-.08),at(right,1.754,-.08),at(right,1.442,.49),at(left,1.442,.49)],top);
      this.face([at(left,1.747,-.087),at(right,1.747,-.087),at(right,1.435,.48),at(left,1.435,.48)],lining);
      this.face([at(left,1.442,.49),at(right,1.442,.49),at(right,1.315,.493),
        at(mid,1.260,.50),at(left,1.315,.493)],edge);
      this.face([at(left,1.865,-.278),at(right,1.865,-.278),at(right,1.644,-.483),at(left,1.644,-.483)],lining);
    }

    const wheelPoint = (dx,radius,angle) => [x+dx,.347+Math.sin(angle)*radius,z-.21+Math.cos(angle)*radius];
    const facets = 12;
    for (let i=0;i<facets;i++) {
      const a = i*Math.PI*2/facets;
      const b = (i+1)*Math.PI*2/facets;
      for (const side of [.771,.911]) {
        this.face([wheelPoint(side,.348,a),wheelPoint(side,.348,b),
          wheelPoint(side,.252,b),wheelPoint(side,.252,a)],side>.8 ? '#80523c' : '#6d4734');
      }
      this.face([wheelPoint(.771,.348,a),wheelPoint(.771,.348,b),
        wheelPoint(.911,.348,b),wheelPoint(.911,.348,a)],i<6 ? '#98634a' : '#744833');
      this.face([wheelPoint(.771,.252,a),wheelPoint(.771,.252,b),
        wheelPoint(.911,.252,b),wheelPoint(.911,.252,a)],'#6f4733');
    }
    for (let i=0;i<6;i++) {
      const a = i*Math.PI/3+.15;
      const spoke = (dx) => [wheelPoint(dx,.05,a-.40),wheelPoint(dx,.257,a-.13),
        wheelPoint(dx,.257,a+.13),wheelPoint(dx,.05,a+.40)];
      const outer = spoke(.867);
      const inner = spoke(.801);
      this.face(outer,'#d69b62');
      this.face(inner,'#986537');
      for (let j=0;j<4;j++) this.face([outer[j],outer[(j+1)%4],inner[(j+1)%4],inner[j]],wood[j]);
    }
    this.box(x+.86,.269,z-.21,.158,.156,.154,honey);
    for (const dx of [-.70,.70]) {
      this.face(Array.from({length:6},(_,i) => {
        const a = i*Math.PI/3;
        return [x+dx+Math.cos(a)*.046,.716+Math.sin(a)*.046,z+.489];
      }),'#dfaa72');
    }
  }

  marketStall(x,z) {
    const wood = ['#e0a671','#9d633d','#875330','#af754c','#c88d58'];
    const shade = ['#c78d5b','#784829','#6f442a','#96643e','#ad7549'];
    const caps = ['#e5ab74','#a86b3d','#945b36','#b67b4d','#d19762'];
    const greens = ['#a2aa77','#8f9a68','#9ba570','#879262'];
    const at = (u,y,v) => [x+u,y,z+v];
    const boardColors = (i) => ['#a9b17f','#62704a','#596543',greens[(i+1)%4],greens[i%4]];
    this.box(x,.105,z,1.44,.55,.93,['#7b855a','#66704a','#5d6745']);
    for (let i=0;i<8;i++) {
      this.box(x+(i-3.5)*.174,.117,z+.487,.169,.525,.043,boardColors(i));
    }
    for (const side of [-1,1]) {
      for (let i=0;i<5;i++) {
        this.box(x+side*.73,.117,z+(i-2)*.183,.043,.525,.178,boardColors(i));
      }
      this.box(x+side*.75,.074,z,.079,.105,1.03,wood);
      this.box(x+side*.75,.595,z,.079,.078,1.03,shade);
      for (const depth of [-.488,.488]) {
        this.box(x+side*.732,0,z+depth,.138,.68,.14,wood);
        this.box(x+side*.732,.781,z+depth,.126,depth>0 ? .621 : .925,.128,wood);
      }
      const brace = (a,b,c,d,depth) => {
        const front = [a,b,c,d].map(([u,y])=>at(side*u,y,depth));
        const back = front.map(([px,y,pz])=>[px,y,pz-.046]);
        this.face(front,wood[4]);
        for (let i=0;i<4;i++) {
          const next=(i+1)%4;
          this.face([front[i],front[next],back[next],back[i]],shade[i]);
        }
      };
      brace([.67,.16],[.67,.30],[.33,.658],[.19,.658],.568);
      brace([.70,1.132],[.70,1.236],[.489,1.422],[.384,1.413],.465);
      this.prism(x+side*.732,z-.488,1.672,.075,.102,.127,caps,6,Math.PI/6);
      this.prism(x+side*.732,z-.488,1.747,.075,.127,.092,caps,6,Math.PI/6);
    }
    for (const y of [.074,.595]) this.box(x,y,z+.526,1.49,.094,.082,wood);
    for (let i=0;i<5;i++) {
      const u=(i-2)*.34;
      const rear = -.63, front = .63, top = .783;
      const left = u-.167, right = u+.167;
      const seamLeft = .09+i*.018, seamRight = .14+i*.018;
      const corners = [[left,rear],[right,rear],[right,front],[left,front]];
      for (let edge=0;edge<4;edge++) {
        const [a,b] = corners[edge];
        const [c,d] = corners[(edge+1)%4];
        this.face([at(a,.66,b),at(c,.66,d),at(c,top,d),at(a,top,b)],wood[edge+1]);
      }
      this.face([at(left,top,rear),at(right,top,rear),
        at(right,top,seamRight),at(left,top,seamLeft)],'#af774c');
      this.face([at(left,top,seamLeft),at(right,top,seamRight),
        at(right,top,front),at(left,top,front)],wood[0]);
    }
    this.box(x,1.684,z-.488,1.59,.10,.125,wood);
    for (let i=0;i<7;i++) {
      const left = (i-3.5)*.25;
      const right = (i-2.5)*.25;
      const [lit,fold,hem,lining] = i%2
        ? ['#f1846b','#e17760','#cc5946','#a84939']
        : ['#f9e7c5','#f1d8ae','#dfbd90','#c19e73'];
      const ridge = [1.69,-.457], shoulder = [1.59,-.248], eave = [1.384,.658];
      const span = (a,b,color) => this.face([at(left,...a),at(right,...a),
        at(right,...b),at(left,...b)],color);
      span(ridge,shoulder,fold);
      span(shoulder,eave,lit);
      span(ridge,[1.415,-.715],lining);
      this.face([at(left,...eave),at(right,...eave),at(right,1.267,.661),
        at((left+right)/2,1.206,.67),at(left,1.267,.661)],hem);
    }
  }

  singleSwing(x,z) {
    const timber = ['#cb805e','#a05d42','#ae684c','#b97151'];
    const honey = ['#dfa46e','#b2764a','#99633f','#c38a54'];
    const hemp = ['#e8c496','#c7a479','#ad885e','#d8b489'];
    for (const dx of [-.65,.65]) {
      for (const sign of [-1,1]) {
        const section = (height,dz,width,depth) => [
          [x+dx-width/2,height,z+dz+depth/2],[x+dx+width/2,height,z+dz+depth/2],
          [x+dx+width/2,height,z+dz-depth/2],[x+dx-width/2,height,z+dz-depth/2],
        ];
        const foot = section(0,sign*.47,.168,.176);
        const shoulder = section(1.58,sign*.053,.163,.158);
        const cap = section(sign>0 ? 1.733 : 1.686,sign*.025,.146,.135);
        for (let i=0;i<4;i++) {
          const next = (i+1)%4;
          this.face([foot[i],foot[next],shoulder[next],shoulder[i]],timber[(i+(sign<0 ? 1 : 0))%4]);
          this.face([shoulder[i],shoulder[next],cap[next],cap[i]],timber[i]);
        }
        this.face(cap,'#da9470');
      }
      this.box(x+dx,.50,z,.128,.116,.656,honey);
    }

    const beamProfile = [[-.05,1.45],[.05,1.45],[.091,1.49],[.091,1.60],
      [.051,1.641],[-.051,1.641],[-.091,1.60],[-.091,1.49]];
    const beamEnd = (dx) => beamProfile.map(([dz,y]) => [x+dx,y,z+dz]);
    const left = beamEnd(-.91);
    const right = beamEnd(.91);
    for (let i=0;i<beamProfile.length;i++) {
      const next = (i+1)%beamProfile.length;
      this.face([left[i],right[i],right[next],left[next]],i>=3&&i<=5 ? honey[0] : honey[i%4]);
    }
    this.face(left,honey[0]);
    this.face(right,honey[3]);

    const seatHeight = .505;
    this.box(x,.405,z+.096,.93,.072,.343,honey);
    const holes = [-.337,.337];
    const seatEdges = [-.465,holes[0]-.042,holes[0]+.042,holes[1]-.042,holes[1]+.042,.465];
    for (let i=0;i<seatEdges.length-1;i++) {
      const start = seatEdges[i];
      const width = seatEdges[i+1]-start;
      const center = x+start+width/2;
      if (i%2===0) this.box(center,.477,z+.096,width,.028,.343,honey);
      else {
        this.box(center,.477,z+.001,width,.028,.153,honey);
        this.box(center,.477,z+.218,width,.028,.099,honey);
        this.box(center,.477,z+.116,width,.005,.078,['#996039','#8f5935']);
      }
    }
    for (const dx of holes) {
      const inner = beamProfile.map(([dz,y]) => [dz*1.03,1.545+(y-1.545)*1.03]);
      const outer = beamProfile.map(([dz,y]) => [dz*1.21,1.545+(y-1.545)*1.21]);
      for (let i=0;i<outer.length;i++) {
        const next = (i+1)%outer.length;
        const at = (side,[dz,y]) => [x+dx+side*.028,y,z+dz];
        this.face([at(-1,outer[i]),at(1,outer[i]),at(1,outer[next]),at(-1,outer[next])],hemp[i%4]);
        for (const side of [-1,1]) {
          this.face([at(side,inner[i]),at(side,outer[i]),at(side,outer[next]),at(side,inner[next])],hemp[side===1 ? 1 : 3]);
        }
      }
      const bottom = this.ring(x+dx,seatHeight-.025,z+.116,.027,6,.15);
      const top = this.ring(x+dx,1.492,z+.103,.027,6,.15);
      for (let i=0;i<bottom.length;i++) {
        const next = (i+1)%bottom.length;
        this.face([bottom[i],bottom[next],top[next],top[i]],hemp[i%4]);
      }
    }
  }

  swing(x,z) {
    const wood = ['#d8a06a','#bf8653','#9a683f','#a57349','#cb925d'];
    const olive = ['#b6b982','#777e53','#838b5b','#969d68','#a4aa73'];
    const coral = ['#ff967b','#b1503b','#bd5944','#dc7056','#ef8468'];
    const rope = ['#f3dfb8','#d8bf95','#c1a478','#e8cfa5','#f6e4c1'];
    const join = (lower,upper,palette,offset=0) => {
      for (let i=0;i<lower.length;i++) {
        const next = (i+1)%lower.length;
        this.face([lower[i],lower[next],upper[next],upper[i]],palette[(i+offset)%palette.length]);
      }
    };
    for (const side of [-1,1]) {
      for (const end of [-1,1]) {
        const section = (y,dx,dz,r) => this.ring(x+side*dx,y,z+end*dz,r,6,Math.PI/6);
        const foot = section(0,.72,.48,.114);
        const knee = section(.56,.696,.325,.105);
        const neck = section(1.37,.647,.085,.087);
        const head = section(1.59,.64,.028,.088);
        join(foot,knee,wood,end>0 ? 0 : 1);
        join(knee,neck,wood,end>0 ? 0 : 1);
        join(neck,head,wood,end>0 ? 0 : 1);
        this.face(head,wood[0]);
      }
      this.box(x+side*.70,.485,z,.138,.115,.703,olive);
      for (const dz of [-.255,.255]) {
        const peg = this.ring(0,0,0,.033,6).map(([u,,v]) => [x+side*.773,.542+u,z+dz+v]);
        this.face(peg,'#f1d6ad');
      }
    }
    this.box(x,1.47,z,1.53,.155,.17,wood);
    for (const dx of [-.674,.674]) {
      const cap = (y,r) => this.ring(x+dx,y,z,r,6,Math.PI/6);
      join(cap(1.44,.118),cap(1.59,.146),olive);
      join(cap(1.59,.146),cap(1.705,.102),olive,2);
      this.face(cap(1.705,.102),olive[0]);
    }
    for (const dx of [-.264,.264]) {
      this.box(x+dx,1.454,z,.088,.193,.207,coral);
      const twist = (y,turn,radius) => this.ring(x+dx,y,z+.026,radius,6,turn*Math.PI/3);
      for (let i=0;i<14;i++) {
        join(twist(.55+i*.065,i,.029),twist(.55+(i+1)*.065,i+1,.029),rope,1);
      }
      join(twist(.49,0,.037),twist(.532,.5,.062),rope);
      join(twist(.532,.5,.062),twist(.579,1,.036),rope,1);
    }
    const seat = (y,w,d) => [
      [-w+.04,d],[w-.04,d],[w,d-.04],[w,-d+.04],
      [w-.04,-d],[-w+.04,-d],[-w,-d+.04],[-w,d-.04],
    ].map(([u,v])=>[x+u,y,z+.026+v]);
    const rim = seat(.476,.385,.178);
    join(seat(.416,.363,.156),rim,coral,1);
    const top = seat(.506,.369,.162);
    join(rim,top,coral);
    this.face(top,coral[4]);
  }

  singleTent(x,z) {
    const front = .65;
    const back = -.66;
    const peak = 1.32;
    const hem = .065;
    const width = .73;
    const wood = ['#bc8051','#956039','#a87145','#cc935f'];
    const coral = ['#f28165','#ce654e','#de7157','#ff9a7b'];
    const at = (dx,y,dz) => [x+dx,y,z+dz];
    for (const side of [-1,1]) {
      const skin = (t,dz) => at(side*width*t,peak+(hem-peak)*t,dz);
      const ridgeFront = skin(0,front);
      const ridgeBack = skin(0,back);
      const bottomFront = skin(.90,front);
      const bottomBack = skin(.90,back);
      const fold = at(side*.36,.733,-.06);
      const lowerFold = at(side*.601,.287,.13);
      const fabric = side>0
        ? ['#e6ae63','#d7a15b','#dda760','#ce9753','#d7a061','#e2a962']
        : ['#efb86b','#e8ac5c','#eab368','#dba059','#e1a45f','#efb46a'];
      this.face([ridgeFront,ridgeBack,fold],fabric[0]);
      this.face([ridgeBack,bottomBack,lowerFold,fold],fabric[1]);
      this.face([bottomBack,bottomFront,lowerFold],fabric[2]);
      this.face([bottomFront,ridgeFront,fold,lowerFold],fabric[3]);
      this.face([bottomFront,bottomBack,skin(1,back),skin(1,front)],side>0 ? coral[2] : coral[0]);
      const lining = (t,dz) => at(side*(width*t-.019),peak+(hem-peak)*t-.017,dz);
      this.face([lining(0,front),lining(1,front),lining(1,back),lining(0,back)],'#a06b38');
      this.face([skin(1,front),skin(1,back),lining(1,back),lining(1,front)],'#aa513e');

      // The entrance stays open between the shaped, coral-bound flaps.
      const lip = [at(0,1.14,front),at(side*.082,.70,front+.015),at(side*.277,hem,front+.038)];
      const seam = [at(0,1.14,front),at(side*.132,.70,front+.011),at(side*.374,hem,front+.027)];
      const shoulder = skin(.52,front);
      this.face([ridgeFront,shoulder,seam[1],seam[0]],'#f6c37b');
      this.face([shoulder,skin(.90,front),at(side*.339,.19,front+.022),seam[1]],'#efb96f');
      this.face([skin(.90,front),skin(1,front),seam[2],at(side*.339,.19,front+.022)],coral[0]);
      for (let i=0;i<2;i++) this.face([lip[i],lip[i+1],seam[i+1],seam[i]],i===0 ? coral[0] : coral[2]);
      this.face([lip[0],lip[1],lip[2],at(side*.261,hem,front+.011),at(side*.067,.70,front-.011)],'#bc5b42');

      for (const dz of [front+.018,back-.018]) {
        const postRing = (cx,y,radius,depth) => [
          at(cx-radius,y,dz+depth),at(cx+radius,y,dz+depth),
          at(cx+radius,y,dz-depth),at(cx-radius,y,dz-depth),
        ];
        const foot = postRing(side*.777,.021,.041,.052);
        const head = postRing(-side*.124,side===1 ? 1.57 : 1.462,.040,.049);
        for (let i=0;i<4;i++) {
          const next = (i+1)%4;
          this.face([foot[i],foot[next],head[next],head[i]],wood[i]);
        }
        this.face(head,wood[3]);
      }
    }
    this.face([at(-width,hem,back),at(width,hem,back),at(0,peak,back)],'#c89455');
    this.face([at(-width,hem-.016,front),at(width,hem-.016,front),
      at(width,hem-.016,back),at(-width,hem-.016,back)],'#b98042');
    this.face([at(-.30,hem-.015,front-.015),at(.30,hem-.015,front-.015),
      at(.22,hem-.015,.11),at(-.18,hem-.015,.19)],'#c58d4d');
    this.box(x,1.313,z,.084,.086,1.39,wood);
    for (const dz of [front+.019,back-.019]) {
      this.prism(x,z+dz,1.296,.058,.108,.118,coral,8);
      this.prism(x,z+dz,1.354,.048,.118,.092,coral,8);
    }
  }

  tent(x,z) {
    const wood = ['#bf8b59','#845833','#a57145','#ad784a'];
    const olive = ['#a1a56a','#767d4e','#8c925e','#93985f'];
    const front = .77;
    const back = -.78;
    const canvas = [
      ['#f6cc76','#efbf65','#e1aa51','#e6ae55','#f1be67','#dda34c'],
      ['#dca447','#c6903f','#cf9944','#bd8738','#d39b45','#bc8436'],
    ];
    for (const side of [-1,1]) {
      const at = (slope,depth) => [x+side*.82*slope,1.33-1.245*slope,z+depth];
      const lining = (slope,depth) =>
        [x+side*.791*slope,1.302-1.225*slope,z+depth-Math.sign(depth)*.014];
      const bands = [[0,.52],[.52,.79],[.79,.865],[.865,1]];
      this.face([lining(0,back),lining(1,back),lining(1,front),lining(0,front)],side<0 ? '#987047' : '#78512f');
      for (const [row,[a,b]] of bands.entries()) {
        for (let i=0;i<3;i++) {
          const p = back+(front-back)*i/3;
          const q = back+(front-back)*(i+1)/3;
          const colors = canvas[Number(side>0)];
          const tint = row === 2 ? (side<0 ? '#f2d6a3' : '#d2a875') : row === 3 ? (side<0 ? '#d27a61' : '#aa5542') : colors[(row*3+i)%6];
          const shade = row > 1 ? tint : colors[(row*3+i+1)%6];
          this.face([at(a,p),at(a,q),at(b,p)],tint);
          this.face([at(a,q),at(b,q),at(b,p)],shade);
        }
        const binding = row === 2 ? '#d8b081' : row === 3 ? '#ac5745' : '#b47f38';
        for (const depth of [back,front]) {
          this.face([at(a,depth),at(b,depth),lining(b,depth),lining(a,depth)],binding);
        }
      }
      this.face([at(1,back),at(1,front),lining(1,front),lining(1,back)],'#9f4f3d');
      this.face([at(.971,back),at(.971,front),at(.989,front),at(.989,back)].map(([px,y,pz]) =>
        [px+side*.003,y+.002,pz]),side<0 ? '#ed9a7b' : '#d98265');
    }

    // The front panels end at the opening, so the shaded floor and rear wall are visible inside.
    this.face([[x-.82,.085,z+back],[x+.82,.085,z+back],[x,1.33,z+back]],'#65482f');
    this.face([[x-.78,.079,z+front],[x+.78,.079,z+front],[x+.78,.079,z+back],[x-.78,.079,z+back]],'#775535');
    this.face([[x-.45,.086,z+front],[x+.45,.086,z+front],[x+.25,.086,z+.38],[x-.34,.086,z+.33]],'#be9667');
    this.face([[x-.34,.086,z+.33],[x+.25,.086,z+.38],[x+.35,.086,z+.08],[x-.25,.086,z+.03]],'#94724f');
    for (const side of [-1,1]) {
      const panel = (dx,y,depth=.775) => [x+side*dx,y,z+depth];
      const cloth = (outer,thickness,color,innerColor,edge) => {
        const inner = outer.map(([px,y,pz])=>[px,y,pz-thickness]);
        this.face(outer,color);
        this.face(inner,innerColor);
        for (let i=0;i<outer.length;i++) {
          const n = (i+1)%outer.length;
          this.face([outer[i],outer[n],inner[n],inner[i]],edge);
        }
      };
      cloth([panel(.82,.085),panel(.45,.085),panel(.265,.51),panel(0,1.035),panel(0,1.33)],
        .023,side<0 ? '#f8e0b3' : '#dfbc8f','#b69060','#d4ac77');
      this.face([panel(.82,.085,.779),panel(.45,.085,.779),panel(.40,.235,.779),panel(.724,.235,.779)],side<0 ? '#df8168' : '#ca7057');
      cloth([panel(0,1.035,.788),panel(.13,.79,.80),panel(.276,.473,.853),panel(.226,.436,.846)],
        .031,'#d7735a','#883d30','#aa513e');
      this.face([panel(0,1.035,.790),panel(.226,.436,.846),panel(.158,.467,.823)],'#ae4f3d');
      cloth([panel(.187,.46,.845),panel(.277,.466,.862),panel(.443,.085,.88),panel(.295,.085,.891)],
        .035,'#eb8b70','#954637','#b65b49');
      this.face([panel(.187,.46,.845),panel(.295,.085,.891),panel(.213,.085,.864)],'#bc624c');
      this.box(x+side*.231,.421,z+.852,.118,.057,.060,olive);
    }

    for (const depth of [back-.023,front+.031]) {
      for (const side of [-1,1]) {
        const start = [x+side*.86,.015,z+depth];
        const end = [x-side*.128,1.535,z+depth];
        const beam = (from,to,radius,colors) => {
          const [dx,dy] = [to[0]-from[0],to[1]-from[1]];
          const length = Math.hypot(dx,dy);
          const nx = -dy/length*radius;
          const ny = dx/length*radius;
          const section = ([px,py,pz]) => [[px+nx,py+ny,pz-radius],[px+nx,py+ny,pz+radius],
            [px-nx,py-ny,pz+radius],[px-nx,py-ny,pz-radius]];
          const a = section(from);
          const b = section(to);
          for (let i=0;i<4;i++) {
            const next = (i+1)%4;
            this.face([a[i],a[next],b[next],b[i]],colors[i]);
          }
          this.face(b,colors[0]);
        };
        const along = (t) => start.map((value,i)=>value+(end[i]-value)*t);
        beam(start,end,.044,wood);
        beam(along(.10),along(.155),.052,olive);
      }
      this.box(x,1.288,z+depth,.223,.08,.106,olive);
    }
  }

  lookout(x,z) {
    const posts = ['#b97242','#91512f','#a76136','#c78551','#d4965e'];
    const rails = ['#df9b52','#b77538','#c78a4a','#d9964f','#f1b66c'];
    const boards = ['#d39354','#ac683d','#bf7945','#c58448','#edae68'];
    const square = (cx,y,cz,half) => [
      [x+cx-half,y,z+cz+half],[x+cx+half,y,z+cz+half],
      [x+cx+half,y,z+cz-half],[x+cx-half,y,z+cz-half],
    ];
    const timber = (foot,head,footWidth,headWidth,colors) => {
      const bottom = square(...foot,footWidth/2);
      const top = square(...head,headWidth/2);
      for (let i=0;i<4;i++) {
        const next = (i+1)%4;
        this.face([bottom[i],bottom[next],top[next],top[i]],colors[i]);
      }
      this.face(top,colors[4]);
    };

    for (const side of [-1,1]) {
      for (const end of [-1,1]) {
        timber([side*.66,0,end*.58],[side*.55,1.18,end*.49],.21,.19,posts);
        timber([side*.55,1.18,end*.49],[side*.50,2.24,end*.44],.19,.16,posts);
        timber([side*.61,.79,end*.54],[side*.27,1.12,end*.50],.13,.13,rails);
        timber([side*.61,.79,end*.54],[side*.55,1.12,end*.23],.13,.13,rails);
      }
      this.box(x+side*.55,1.22,z,.10,.105,1.01,posts);
      this.box(x+side*.55,1.61,z,.15,.13,1.10,rails);
      this.box(x+side*.55,1.31,z,.09,.30,.09,rails);
      timber([side*.23,0,.94],[side*.23,1.24,.58],.115,.115,boards);
    }
    for (const height of [.22,.46,.70,.94]) {
      this.box(x,height,z+.94-height*(.36/1.24),.46,.078,.105,rails);
    }
    for (let i=0;i<5;i++) this.box(x+(i-2)*.267,1.06,z,.258,.16,1.25,boards);
    this.box(x,1.22,z-.49,1.10,.105,.095,posts);
    this.box(x,1.61,z-.49,1.10,.13,.13,rails);
    for (const dx of [-.18,.18]) this.box(x+dx,1.31,z-.49,.075,.30,.09,rails);

    const brim = square(0,2.16,0,.75);
    const eaves = square(0,2.25,0,.75);
    const shoulder = square(-.018,2.57,-.015,.33);
    const peak = square(-.036,2.86,-.030,.096);
    const roof = [
      ['#ef6b57','#fa7863','#e95f4f','#c84e3e'],
      ['#d45948','#dc6451','#c35042','#ad4739'],
      ['#ce5446','#db5a48','#e56553','#b64b3c'],
      ['#ef7159','#e86a55','#f77b63','#c65644'],
    ];
    for (let side=0;side<4;side++) {
      const next = (side+1)%4;
      const [upper,lit,shade,edge] = roof[side];
      this.face([brim[side],brim[next],eaves[next],eaves[side]],edge);
      this.face([shoulder[side],shoulder[next],peak[next],peak[side]],upper);
      const midpoint = (ring,t) => ring[side].map((value,axis) =>
        value+(ring[next][axis]-value)*t);
      this.face([eaves[side],midpoint(eaves,.42),midpoint(shoulder,.56),shoulder[side]],lit);
      this.face([midpoint(eaves,.42),eaves[next],shoulder[next],midpoint(shoulder,.56)],shade);
    }
    this.face(brim,'#963e31');
    this.box(x-.036,2.83,z-.030,.21,.13,.20,rails);
  }

  lighthouse(x,z) {
    const angle = Math.PI/8;
    const stone = ['#a6a382','#929071','#858367','#979577','#aeaa88','#a6a383','#9a9776','#888567'];
    const coral = ['#c25845','#d36a52','#ea7b62','#ed8068','#dc7058','#ca5d48','#b44d3e','#a3493c'];
    const ivory = ['#d6c2a4','#e7d0b0','#f8e4c7','#ffedd1','#f2dec0','#ddc8aa','#c8b395','#bfaa90'];
    const wood = ['#bb8754','#926238','#a57246','#cb955e'];
    const olive = ['#a7a37c','#7d7c5b','#92906d','#b6b18a'];
    const bronze = ['#8c7954','#665a40','#786847','#a28f63'];
    const ring = (y,r) => this.ring(x,y,z,r,8,angle);
    const tier = (y,h,a,b,colors) => this.prism(x,z,y,h,a,b,colors,8,angle);
    tier(0,.105,.62,.64,stone);
    tier(.105,.105,.64,.562,stone);
    const tower = [[.21,.562],[.545,.516],[.88,.473],[1.215,.428],[1.55,.385],[1.88,.34]];
    for (let i=0;i<tower.length-1;i++) {
      const [y,a] = tower[i];
      const [top,b] = tower[i+1];
      tier(y,top-y,a,b,i%2 ? coral : ivory);
    }

    const opening = (cx,y,depth,w,h,trim,inset) => {
      const shape = (width,height,bottom,dz) => [
        [x+cx-width,bottom,z+dz],[x+cx+width,bottom,z+dz],
        [x+cx+width,bottom+height*.76,z+dz],[x+cx,bottom+height,z+dz],
        [x+cx-width,bottom+height*.76,z+dz],
      ];
      const back = shape(w,h,y,depth-.092);
      const rim = shape(w,h,y,depth);
      const recess = shape(w*.74,h*.79,y+h*.09,depth-.009);
      for (let i=0;i<rim.length;i++) {
        const next = (i+1)%rim.length;
        this.face([rim[i],rim[next],recess[next],recess[i]],trim[i%trim.length]);
        this.face([rim[i],back[i],back[next],rim[next]],trim[(i+1)%trim.length]);
      }
      this.face(recess,inset);
    };
    opening(.027,.19,.556,.161,.46,wood,'#895a32');
    for (const dx of [-.066,0,.065]) this.box(x+.027+dx,.244,z+.551,.007,.255,.011,['#724726','#956039']);
    const handle = this.ring(0,0,0,.021,8);
    const grip = ([dx,,dy],scale) => [x+.089+dx*scale,.355+dy*scale,z+.57];
    for (let i=0;i<handle.length;i++) {
      const a = handle[i], b = handle[(i+1)%handle.length];
      this.face([grip(a,1),grip(b,1),grip(b,.56),grip(a,.56)],bronze[i%bronze.length]);
    }
    for (let i=0;i<3;i++) this.box(x+.027,i*.067,z+.635-i*.035,.279,.067,.20,stone);
    for (const [y,depth] of [[.69,.49],[1.08,.44],[1.47,.391]]) {
      opening(.035,y,depth,.082,.238,['#f2dab3','#d6b891','#fce6c2','#e6cca5'],'#384546');
      this.box(x+.035,y+.022,z+depth-.003,.017,.17,.012,wood);
      this.box(x+.035,y+.105,z+depth-.003,.12,.016,.012,wood);
    }

    tier(1.883,.102,.524,.542,wood);
    const brackets = ring(1.88,.493);
    for (const [px,y,pz] of brackets) {
      const dx = px-x, dz = pz-z;
      const lower = [x+dx*.73,1.72,z+dz*.73];
      const left = [px+dz*.11,y,pz-dx*.11];
      const right = [px-dz*.11,y,pz+dx*.11];
      const inside = [x+dx*.68,y,z+dz*.68];
      this.face([lower,left,right],wood[0]);
      this.face([lower,inside,left],wood[1]);
      this.face([lower,right,inside],wood[2]);
    }
    const posts = ring(1.985,.467);
    const outside = ring(2.122,.486);
    const inside = ring(2.122,.444);
    const up = ([px,y,pz]) => [px,y+.034,pz];
    for (let i=0;i<8;i++) {
      const [px,py,pz] = posts[i];
      this.prism(px,pz,py,.18,.036,.033,olive,6,angle);
      this.prism(px,pz,2.155,.023,.039,.03,olive,6,angle);
      const next = (i+1)%8;
      const a = outside[i], b = outside[next], c = inside[next], d = inside[i];
      this.face([a,b,up(b),up(a)],olive[1]);
      this.face([d,c,up(c),up(d)],olive[2]);
      this.face([up(a),up(b),up(c),up(d)],olive[0]);
    }

    tier(1.985,.068,.349,.345,bronze);
    tier(2.053,.046,.094,.078,bronze);
    tier(2.099,.13,.075,.114,['#fff0ad','#ffcb62','#ffde81','#ffe89c']);
    tier(2.229,.086,.114,.037,['#ffe59b','#f5b947','#ffd375']);
    const glassBottom = ring(2.053,.326);
    const glassTop = ring(2.405,.326);
    for (let i=0;i<8;i++) {
      const [px,,pz] = glassBottom[i];
      this.prism(px,pz,2.028,.391,.025,.025,bronze,4,angle);
      const next = (i+1)%8;
      this.face([glassBottom[i],glassBottom[next],glassTop[next],glassTop[i]],i%2 ? '#ffbf5363' : '#ffd77972');
    }
    tier(2.387,.042,.345,.37,bronze);
    this.face(ring(2.429,.462),'#984735');
    tier(2.429,.059,.462,.471,['#ac4a37','#bd503c','#d25e46','#df6d52']);
    tier(2.488,.289,.471,.096,coral);
    tier(2.777,.061,.096,.10,olive);
    tier(2.838,.071,.10,.036,stone);
    tier(2.909,.057,.036,.051,bronze);
    tier(2.966,.131,.051,0,stone);
  }

  hitDecoration(x,y) {
    const offsets = [[0,0],[3,0],[-3,0],[0,3],[0,-3]];
    for (const [dx,dy] of offsets) {
      let nearest = -Infinity;
      let hit = null;
      for (const {item,faces} of this.editableMeshes) {
        for (const {points} of faces) {
          const [a] = points;
          for (let i = 1; i < points.length-1; i++) {
            const depth = this.triangleDepth(x+dx,y+dy,a,points[i],points[i+1]);
            if (depth >= nearest && depth !== -Infinity) {
              nearest = depth;
              hit = item;
            }
          }
        }
      }
      if (hit) return hit;
    }
    return null;
  }

  triangleDepth(x,y,[ax,ay,az],[bx,by,bz],[cx,cy,cz]) {
    const area = (bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
    if (Math.abs(area) < .001) return -Infinity;
    const u = ((x-ax)*(cy-ay)-(y-ay)*(cx-ax))/area;
    const v = ((bx-ax)*(y-ay)-(by-ay)*(x-ax))/area;
    if (u < 0 || v < 0 || u+v > 1) return -Infinity;
    return az+(bz-az)*u+(cz-az)*v;
  }

  draw() {
    const rect = this.canvas.getBoundingClientRect();
    this.width = rect.width;
    this.height = rect.height;
    if (!this.width || !this.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(this.width * dpr);
    const height = Math.round(this.height * dpr);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.context.setTransform(dpr,0,0,dpr,0,0);
    this.context.clearRect(0,0,this.width,this.height);
    this.scale = Math.min(this.width / 23, this.height / 17) * this.zoom;
    this.cos = Math.cos(this.yaw);
    this.sin = Math.sin(this.yaw);
    this.pitchSin = Math.sin(this.tilt);
    this.pitchCos = Math.cos(this.tilt);
    this.faces = [];
    this.editableMeshes = [];

    for (const [factor,color] of [[1.09,'#a9dcd34f'],[1.04,'#bee4d9'],[1,'#f8dba6'],[.933,'#d7d58a'],[.915,'#b4c85c']]) {
      this.flat(this.shore.map(([x,y,z]) => [x*factor,y,z*factor]),color);
    }

    this.drawGroundDetails?.();
    for (const {vertices,color} of this.groundCover) this.face(vertices,color);
    let selectionFaces = null;
    const shadowRadii = { 0:.52, 1:.40, 2:.16, 3:.53, 4:.49, 5:.48, 6:.16, 7:.26, 8:.384 };
    for (const item of this.items) {
      const [x,z] = this.itemWorld(item);
      const isLookout = item.index === 20 && this.lookoutLevel !== 2;
      const isSmallLibrary = item.index === 16 && this.readingCornerLevel === 2;
      const scale = isLookout ? .98 : isSmallLibrary ? .917 : islandModelScales[item.index] ?? 1;
      const heightScale = isLookout ? 1.36 : ({12:.79,14:.36}[item.index] ?? scale);
      const angle = (item.rotation ?? 0)*Math.PI/2;
      const size = this.displayScale?.(item) ?? 1;
      this.modelTransform = {
        x, z, scale:scale*size, heightScale:heightScale*size,
        cos:Math.cos(angle), sin:Math.sin(angle),
      };
      const shadowRadius = item.index === 9
        ? .32*(item.rockSize ?? .6)/.6
        : shadowRadii[item.index] ?? .32;
      if (item.index === 11) this.benchShadow(x,z);
      else if (item.index === 15 && !(this.houseLevel > 1)) {
        this.flat([[x-.80,0,z+.74],[x+.80,0,z+.74],[x+1.13,0,z+.38],
          [x+.98,0,z-.74],[x-.80,0,z-.74]],'#53623532');
      }
      else if (item.index === 15) {
        this.flat([[x-.91,0,z+.80],[x+.91,0,z+.80],[x+1.47,0,z+.39],
          [x+1.32,0,z-.42],[x+.91,0,z-.77],[x-.91,0,z-.77]],'#53623535');
        this.flat([[x-.93,0,z+.79],[x+.94,0,z+.82],[x+.94,0,z-.77],[x-.93,0,z-.77]],'#46562d25');
      }
      else if (item.index === 19) {
        this.flat([[x-.83,0,z+.79],[x+.86,0,z+.79],[x+.99,0,z+.59],
          [x+.92,0,z-.16],[x+.55,0,z-1.05],[x-.84,0,z-.80]],'#59663330');
        this.flat([[x-.78,0,z+.77],[x+.81,0,z+.77],[x+.82,0,z-.79],[x-.79,0,z-.78]],'#49582f28');
      }
      else if (item.index === 16 && this.readingCornerLevel !== 2) {
        this.flat([[x-.88,0,z+.61],[x+.84,0,z+.63],[x+1.12,0,z+.30],
          [x+1.04,0,z-.67],[x-.83,0,z-.67]],'#53623530');
      }
      else if (isSmallLibrary) {
        // Rotate the footprint with the building, keeping the cast in the island's light direction.
        const {cos,sin} = this.modelTransform;
        const dx = .46*cos-.27*sin;
        const dz = .46*sin+.27*cos;
        const cast = (u,v) => [x+u+dx,0,z+v+dz];
        this.flat([cast(-.98,-.67),cast(-.24,-.94),cast(.75,-.90),cast(.99,-.44),
          cast(.95,.60),cast(.37,.81),cast(-.83,.77)],'#5362351c');
        this.flat([cast(-.86,-.59),cast(-.16,-.79),cast(.65,-.76),cast(.85,-.34),
          cast(.81,.48),cast(.27,.68),cast(-.73,.64)],'#495a3023');
        this.flat([[x-.90,0,z-.71],[x+.90,0,z-.71],[x+.90,0,z+.75],
          [x+.66,0,z+.75],[x+.63,0,z+.85],[x+.11,0,z+.85],
          [x+.09,0,z+.75],[x-.90,0,z+.75]],'#43522d43');
      }
      else if (item.index === 17 && this.marketStallLevel === 2) {
        this.flat([[x-.80,0,z-.57],[x+.82,0,z-.57],[x+.94,0,z+.60],
          [x+.64,0,z+.72],[x-.81,0,z+.58]],'#53623530');
        this.flat([[x-.81,0,z-.55],[x+.81,0,z-.55],[x+.81,0,z+.55],[x-.81,0,z+.55]],'#43522d36');
      }
      else if (item.index === 18) {
        const upgraded = this.swingLevel === 2;
        const footX = upgraded ? .72 : .65;
        const footZ = upgraded ? .48 : .47;
        for (const dx of [-footX,footX]) for (const dz of [-footZ,footZ]) {
          this.shadow(x+dx,z+dz,.16);
          if (upgraded) this.flat(this.ring(x+dx,0,z+dz,.104,8),'#3f502e66');
        }
        if (upgraded) {
          const {cos,sin} = this.modelTransform;
          const dx = .30*cos-.18*sin;
          const dz = .30*sin+.18*cos;
          this.flat([[x-.62+dx,0,z-.115+dz],[x+.65+dx,0,z-.115+dz],
            [x+.70+dx,0,z+.12+dz],[x-.65+dx,0,z+.12+dz]],'#53623527');
        }
      }
      else if (item.index === 20 && this.lookoutLevel !== 2) {
        for (const dx of [-.66,.66]) for (const dz of [-.58,.58]) {
          this.shadow(x+dx,z+dz,.16);
        }
        this.shadow(x,z+.17,.56);
      }
      else if (item.index === 20) this.shadow(x,z+.08,.57);
      else if (item.index === 14) {
        this.shadow(x-.71,z,.10);
        this.shadow(x+.71,z,.10);
      }
      else this.shadow(x,z,item.index === 9 ? shadowRadius*.82 : shadowRadius);
      const firstFace = this.faces.length;
      this.decoration(item.index,x,z,item.rockSize);
      this.modelTransform = null;
      const faces = this.faces.slice(firstFace);
      this.editableMeshes.push({item,faces});
      if (item === this.selectedItem) selectionFaces = faces;
    }
    if (selectionFaces?.length) {
      const ctx = this.context;
      ctx.save();
      ctx.beginPath();
      for (const {points} of selectionFaces) {
        points.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
        ctx.closePath();
      }
      // The opaque model pass covers the inward half of the stroke and its internal edges.
      ctx.lineWidth = 4.5;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#087b6c';
      ctx.stroke();
      ctx.restore();
    }

    if (!this.meshRenderer.paint(this.faces,this.width,this.height,width,height)) {
      this.faces.sort((a,b)=>a.depth-b.depth);
      this.faces.forEach(({points,color})=>this.polygon(points,color));
    }
    this.onDraw?.(selectionFaces);
  }

  itemWorld(item) {
    return [(item.x-50)*.204,(item.y-50)*.151];
  }

  itemAt(x,z) {
    return {x:50+x/.204,y:50+z/.151};
  }
}
