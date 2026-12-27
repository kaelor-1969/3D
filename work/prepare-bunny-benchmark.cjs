const fs=require('node:fs');
const source=fs.readFileSync('work/bunny/reconstruction/bun_zipper.ply','utf8');
const lines=source.trim().split(/\r?\n/);
const end=lines.indexOf('end_header');
const vertexCount=Number(lines.find(line=>line.startsWith('element vertex ')).split(' ').at(-1));
const faceCount=Number(lines.find(line=>line.startsWith('element face ')).split(' ').at(-1));
const points=Buffer.alloc(vertexCount*12),indices=Buffer.alloc(faceCount*12);
const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
for(let i=0;i<vertexCount;i++){
 const [x,y,z]=lines[end+1+i].trim().split(/\s+/).map(Number);
 for(const [axis,value] of [x,y,z].map(Math.fround).entries()){
   points.writeFloatLE(value,i*12+axis*4);
   min[axis]=Math.min(min[axis],value);
   max[axis]=Math.max(max[axis],value);
 }
}
for(let i=0;i<faceCount;i++){
 const [count,a,b,c]=lines[end+1+vertexCount+i].trim().split(/\s+/).map(Number);
 if(count!==3)throw new Error('Expected triangulated source scan');
 [a,b,c].forEach((vertex,corner)=>indices.writeUInt32LE(vertex,i*12+corner*4));
}
const json={
 asset:{version:'2.0',copyright:'Stanford Computer Graphics Laboratory, Greg Turk and Marc Levoy'},
 scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name:'Stanford Bunny'}],
 meshes:[{primitives:[{attributes:{POSITION:0},indices:1}]}],
 buffers:[{byteLength:points.length+indices.length}],
 bufferViews:[
   {buffer:0,byteLength:points.length,target:34962},
   {buffer:0,byteOffset:points.length,byteLength:indices.length,target:34963}
 ],
 accessors:[
   {bufferView:0,componentType:5126,count:vertexCount,type:'VEC3',min,max},
   {bufferView:1,componentType:5125,count:faceCount*3,type:'SCALAR'}
 ]
};
const encoded=Buffer.from(JSON.stringify(json));
const metadata=Buffer.concat([encoded,Buffer.alloc((4-encoded.length%4)%4,0x20)]);
const header=Buffer.alloc(20),binHeader=Buffer.alloc(8);
header.write('glTF');
header.writeUInt32LE(2,4);
header.writeUInt32LE(28+metadata.length+points.length+indices.length,8);
header.writeUInt32LE(metadata.length,12);
header.write('JSON',16);
binHeader.writeUInt32LE(points.length+indices.length);
binHeader.write('BIN\0',4);
fs.writeFileSync('work/Stanford-Bunny-scan.glb',Buffer.concat([header,metadata,binHeader,points,indices]));
