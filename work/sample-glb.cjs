const fs = require('node:fs');
const corners = Array.from({length:8},(_,i)=>[0,1,2].map(axis=>(i>>axis&1)-.5));
const faces = [[0,2,3,1],[4,5,7,6],[0,4,6,2],[1,3,7,5],[0,1,5,4],[2,6,7,3]];
const normals = [[0,0,-1],[0,0,1],[-1,0,0],[1,0,0],[0,-1,0],[0,1,0]];

const quadIndices=quads=>quads.flatMap((_,i)=>[0,1,2,0,2,3].map(j=>i*4+j));

function makeGLB(quads,faceDirections,extras,indices=quadIndices(quads),
  uv=quads.flatMap(()=>[0,0,1,0,1,1,0,1]),color=[.58,.65,.75,1]) {
  // Separate vertices at each face to represent a hard-normal and UV seam.
  const positions = quads.flat(2);
  const faceNormals = quads.flatMap((_,i)=>Array(4).fill(faceDirections[i]).flat());
  const chunks = [positions,faceNormals,uv].map(values=>{
    const bytes=Buffer.alloc(values.length*4);
    values.forEach((value,i)=>bytes.writeFloatLE(value,i*4));
    return bytes;
  });
  const indexBytes=Buffer.alloc(indices.length*2);
  indices.forEach((value,i)=>indexBytes.writeUInt16LE(value,i*2));
  chunks.push(indexBytes);
  const bin=Buffer.concat(chunks);
  let byteOffset=0;
  const bufferViews=chunks.map((bytes,i)=>{
    const view={buffer:0,byteOffset,byteLength:bytes.length,target:i===3?34963:34962};
    byteOffset+=bytes.length;
    return view;
  });
  const vertexCount=positions.length/3;
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<positions.length;i++){
    const axis=i%3;
    min[axis]=Math.min(min[axis],positions[i]);
    max[axis]=Math.max(max[axis],positions[i]);
  }
  const document={
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,extras}],
    meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2},indices:3,material:0}]}],
    materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorFactor:color,metallicFactor:0,roughnessFactor:.85}}],
    buffers:[{byteLength:bin.length}],bufferViews,
    accessors:[
      {bufferView:0,componentType:5126,count:vertexCount,type:'VEC3',min,max},
      {bufferView:1,componentType:5126,count:vertexCount,type:'VEC3'},
      {bufferView:2,componentType:5126,count:vertexCount,type:'VEC2'},
      {bufferView:3,componentType:5123,count:indices.length,type:'SCALAR'}
    ]
  };
  const json=Buffer.from(JSON.stringify(document));
  const jsonPadded=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,0x20)]);
  const header=Buffer.alloc(20), binHeader=Buffer.alloc(8);
  [0x46546c67,2,28+jsonPadded.length+bin.length,jsonPadded.length,0x4e4f534a]
    .forEach((value,i)=>header.writeUInt32LE(value,i*4));
  binHeader.writeUInt32LE(bin.length,0);
  binHeader.writeUInt32LE(0x004e4942,4);
  return Buffer.concat([header,jsonPadded,binHeader,bin]);
}
const cube=faces.map(face=>face.map(i=>corners[i]));
fs.writeFileSync('outputs/Cube-closed.glb',makeGLB(cube,normals));
fs.writeFileSync('outputs/Cube-open.glb',makeGLB(cube.slice(0,5),normals));
// Copy the top face with separate vertex indices and cyclically reordered triangles.
fs.writeFileSync('outputs/Cube-duplicate.glb',makeGLB(
  [...cube,cube.at(-1)],[...normals,normals.at(-1)],undefined,
  [...quadIndices(cube),25,26,24,26,27,24]
));

function ring(width,y,depth) {
  return [[-width,y,-depth],[-width,y,depth],[width,y,depth],[width,y,-depth]];
}

const bottom=ring(1.125,-.5,.6875), rim=ring(1.125,.3125,.6875);
const innerRim=ring(1,.3125,.5625), inside=ring(1,-.375,.5625);
const lidBottom=ring(1.1875,.375,.75), lidTop=ring(1.1875,.5625,.75);
const chest=[bottom.slice().reverse(),inside];
for(let i=0;i<4;i++){
  const j=(i+1)%4;
  chest.push(
    [bottom[i],bottom[j],rim[j],rim[i]],
    [rim[i],rim[j],innerRim[j],innerRim[i]],
    [inside[j],inside[i],innerRim[i],innerRim[j]]
  );
}
chest.push(lidBottom.slice().reverse(),lidTop);
for(let i=0;i<4;i++){
  const j=(i+1)%4;
  chest.push([lidBottom[i],lidBottom[j],lidTop[j],lidTop[i]]);
}
const normalsFor=quads=>quads.map(([a,b,c])=>{
  const u=b.map((n,i)=>n-a[i]),v=c.map((n,i)=>n-a[i]);
  const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
  const length=Math.hypot(...n);
  return n.map(value=>value/length);
});
// Both disconnected shells are in a single GLB primitive.
const chestNormals=normalsFor(chest);
const lidHinge={
  lidHinge:{part:1,edge:[lidBottom[3],lidBottom[0]]}
};
fs.writeFileSync('outputs/Chest.glb',makeGLB(chest,chestNormals,lidHinge));
fs.writeFileSync('outputs/Chest-manual.glb',makeGLB(chest,chestNormals));

function extrudeFace(quads,face,offset) {
  const cap=face.map(p=>p.map((value,i)=>value+offset[i]));
  const walls=face.map((p,i)=>{
    const j=(i+1)%4;
    return [p,face[j],cap[j],cap[i]];
  });
  quads.splice(quads.indexOf(face),1,cap,...walls);
  return {cap,walls};
}

// A cantilever connected to the left wall enters the lid's sweep above the
// closed position. Its tip stops ahead of the upright lid's plane.
const obstructed=chest.slice();
const left=obstructed.find(quad=>quad.every(p=>p[0]===-1.125));
const extension=extrudeFace(obstructed,left,[-.25,0,0]).cap;
const foot=extrudeFace(obstructed,extension,[-.25,0,0]).walls.find(quad=>quad.every(p=>p[1]===.3125));
const post=extrudeFace(obstructed,foot,[0,.5625,0]).cap;
const top=extrudeFace(obstructed,post,[0,.125,0]);
const joint=top.walls.find(quad=>quad.every(p=>p[0]===-1.375));
extrudeFace(obstructed,joint,[.5,0,0]);
fs.writeFileSync('outputs/Chest-collision.glb',makeGLB(obstructed,normalsFor(obstructed),lidHinge));

function chairRing(x,y,z,width,depth) {
  return ring(width,y,depth).map(([px,py,pz])=>[px+x,py,pz+z]);
}

function loft(rings) {
  const quads=[rings[0].slice().reverse()];
  for(let level=0;level<rings.length-1;level++){
    const bottom=rings[level],top=rings[level+1];
    for(let i=0;i<4;i++){
      const j=(i+1)%4;
      quads.push([bottom[i],bottom[j],top[j],top[i]]);
    }
  }
  quads.push(rings.at(-1));
  return quads;
}

const seat=loft([
  chairRing(0,.53,0,.34,.33),
  chairRing(0,.55,0,.36,.35),
  chairRing(0,.61,0,.36,.35),
  chairRing(0,.63,0,.34,.33)
]);
const chair=[...seat];
const missingFace=seat.length-1;
for(const x of [-1,1]){
  chair.push(...loft([
    chairRing(x*.315,0,.295,.024,.024),
    chairRing(x*.29,.545,.265,.035,.035)
  ]));
  chair.push(...loft([
    chairRing(x*.315,0,-.315,.025,.025),
    chairRing(x*.29,.565,-.273,.036,.033),
    chairRing(x*.29,1.24,-.383,.027,.029)
  ]));
  chair.push(...loft([
    chairRing(x*.288,.455,0,.024,.271),
    chairRing(x*.288,.535,0,.024,.271)
  ]));
}
chair.push(...loft([chairRing(0,.455,.263,.28,.025),chairRing(0,.535,.263,.28,.025)]));
chair.push(...loft([chairRing(0,.75,-.299,.293,.019),chairRing(0,.8,-.307,.293,.019)]));
chair.push(...loft([chairRing(0,.885,-.322,.295,.02),chairRing(0,.935,-.33,.295,.02)]));
const crest=loft([
  chairRing(0,1.08,-.358,.31,.025),
  chairRing(0,1.195,-.377,.31,.025),
  chairRing(0,1.225,-.38,.293,.021)
]);
const copiedFace=chair.length+3;
chair.push(...crest);

// A padded per-face UV atlas makes it possible to compare the intact charts exactly.
const grid=Math.ceil(Math.sqrt(chair.length)), pad=.08;
const chairUV=chair.flatMap((_,i)=>{
  const u=i%grid,v=Math.floor(i/grid);
  return [pad,pad,1-pad,pad,1-pad,1-pad,pad,1-pad]
    .map((value,j)=>(value+(j%2?v:u))/grid);
});
const chairColor=[.42,.23,.12,1];
const cleanIndices=quadIndices(chair);
fs.writeFileSync('outputs/Chair-closed.glb',makeGLB(
  chair,normalsFor(chair),undefined,cleanIndices,chairUV,chairColor
));
const damagedIndices=cleanIndices.filter((_,i)=>Math.floor(i/6)!==missingFace);
const duplicateStart=chair.length*4;
damagedIndices.push(duplicateStart+1,duplicateStart+2,duplicateStart,
  duplicateStart+2,duplicateStart+3,duplicateStart);
const damagedChair=[...chair,chair[copiedFace]];
fs.writeFileSync('outputs/Chair-damaged.glb',makeGLB(damagedChair,normalsFor(damagedChair),undefined,
  damagedIndices,[...chairUV,...chairUV.slice(copiedFace*8,copiedFace*8+8)],chairColor));
