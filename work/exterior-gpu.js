const exteriorGpuShader=`
struct Grid {
  origin: vec4f,
  shape: vec4u,
  tilesY: u32,
}
struct Face {
  a: vec4f,
  b: vec4f,
  c: vec4f,
  low: vec4f,
  high: vec4f,
}
@group(0) @binding(0) var<uniform> grid: Grid;
@group(0) @binding(1) var<storage, read> faces: array<Face>;
@group(0) @binding(2) var<storage, read> bins: array<u32>;
@group(0) @binding(3) var<storage, read_write> output: array<f32>;

fn edgeDistance(offset: vec3f, edge: vec3f) -> f32 {
  let residual = offset - edge * clamp(dot(offset, edge) / dot(edge, edge), 0., 1.);
  return dot(residual, residual);
}

fn faceDistance(p: vec3f, a: vec3f, b: vec3f, c: vec3f) -> f32 {
  let ab = b-a;
  let bc = c-b;
  let ca = a-c;
  let normal = cross(ca, ab);
  let side = vec3f(dot(cross(ab, p-a), normal), dot(cross(bc, p-b), normal),
                   dot(cross(ca, p-c), normal));
  if all(side >= vec3f(0.)) {
    let height = dot(p-a, normal);
    return height * height / dot(normal, normal);
  }
  return min(edgeDistance(p-a, ab), min(edgeDistance(p-b, bc), edgeDistance(p-c, ca)));
}

@compute @workgroup_size(64)
fn sampleGrid(@builtin(global_invocation_id) invocation: vec3u) {
  let id = invocation.x;
  if id >= grid.shape.w * grid.shape.z { return; }
  let x = id % grid.shape.x;
  let y = (id / grid.shape.x) % grid.shape.y;
  let z = id / grid.shape.w;
  let p = grid.origin.xyz + vec3f(vec3u(x, y, z));
  let tile = (z / 4u) * grid.tilesY + y / 4u;
  var squared = 4.;
  var winding = 0;
  // Grid-space tolerances flag ambiguous f32 ray hits for the CPU evaluator.
  let margin = .001;
  for (var i = bins[tile]; i < bins[tile + 1u]; i++) {
    let face = faces[bins[i]];
    let low = face.low.xyz - vec3f(margin);
    let high = face.high.xyz + vec3f(margin);
    let a = face.a.xyz;
    let b = face.b.xyz;
    let c = face.c.xyz;
    let boxDistance = max(max(low-p, p-high), vec3f(0.));
    if dot(boxDistance, boxDistance) < squared {
      squared = min(squared, faceDistance(p, a, b, c));
    }
    if p.x > high.x || any(p.yz < low.yz) || any(p.yz > high.yz) { continue; }
    let e = b - a;
    let f = c - a;
    let det = e.y * f.z - e.z * f.y;
    if abs(det) < margin {
      // A thin projection is only ambiguous near the projected edges.
      let delta = p.yz - a.yz;
      if abs(e.y * delta.y - e.z * delta.x) < margin * max(length(e.yz), 1.) {
        output[id] = 0.;
        return;
      }
      continue;
    }
    let delta = p.yz - a.yz;
    let u = (delta.x * f.z - delta.y * f.y) / det;
    let v = (e.y * delta.y - e.z * delta.x) / det;
    let w = 1. - u - v;
    let baryMargin = margin * min(1. / abs(det), 1.) + .00002;
    if min(u, min(v, w)) < -baryMargin { continue; }
    let hit = a.x + u * e.x + v * f.x - p.x;
    if hit < -margin { continue; }
    if min(u, min(v, w)) <= baryMargin || abs(hit) <= margin {
      output[id] = 0.;
      return;
    }
    winding += select(-1, 1, det > 0.);
  }
  let value = select(-sqrt(squared), sqrt(squared), winding > 0) + .06;
  if abs(value) <= margin { output[id] = 0.; return; }
  output[id] = select(-1., 1., value > 0.) * max(abs(value), .24);
}
`;

function exteriorGpuBins(field,grid,cell){
 const {ny,nz,origin}=grid,tilesY=Math.ceil(ny/4),tilesZ=Math.ceil(nz/4);
 const buckets=Array.from({length:tilesY*tilesZ},()=>[]);
 const faces=new Float32Array(field.index.faces.length*20);
 const binAt=(value,minimum)=>Math.floor(((value-minimum)/cell)/4);
 for(const {id,corners,box} of field.index.faces){
   const vertices=corners.map(point=>point.clone().divideScalar(cell));
   const [a,b,c]=vertices.map(point=>new V(...point.toArray().map(Math.fround)));
   if(b.clone().sub(a).cross(c.clone().sub(a)).lengthSq()<1e-12)return null;
   [...vertices,box.min.clone().divideScalar(cell),box.max.clone().divideScalar(cell)]
     .forEach((point,i)=>faces.set(point.toArray(),id*20+i*4));
   const startY=Math.max(0,binAt(box.min.y-cell*2.01,origin[1]));
   const endY=Math.min(tilesY-1,binAt(box.max.y+cell*2.01,origin[1]));
   const startZ=Math.max(0,binAt(box.min.z-cell*2.01,origin[2]));
   const endZ=Math.min(tilesZ-1,binAt(box.max.z+cell*2.01,origin[2]));
   for(let z=startZ;z<=endZ;z++)for(let y=startY;y<=endY;y++)buckets[z*tilesY+y].push(id);
 }
 const references=buckets.reduce((sum,bucket)=>sum+bucket.length,0);
 if(references*16*grid.nx>180_000_000)return null;
 const bins=new Uint32Array(buckets.length+1+references);
 let offset=buckets.length+1;
 buckets.forEach((bucket,id)=>{
   bins[id]=offset;
   bins.set(bucket,offset);
   offset+=bucket.length;
 });
 bins[buckets.length]=offset;
 return {faces,bins,tilesY};
}

async function sampleExteriorGpu(field,grid,cell){
 const adapter=await navigator.gpu?.requestAdapter({powerPreference:'high-performance'});
 if(!adapter||adapter.info?.isFallbackAdapter)return null;
 const packed=exteriorGpuBins(field,grid,cell);
 if(!packed)return null;
 const {nx,ny,nz,layer,origin}=grid;
 const config=new ArrayBuffer(48);
 new Float32Array(config,0,4).set(origin.map(value=>value/cell));
 new Uint32Array(config,16,5).set([nx,ny,nz,layer,packed.tilesY]);
 const byteCount=layer*nz*4;
 const device=await adapter.requestDevice();
 let values;
 device.pushErrorScope('validation');
 try{
   const buffer=(size,usage)=>device.createBuffer({size,usage});
   const upload=(data,usage)=>{
     const destination=buffer(data.byteLength,usage|GPUBufferUsage.COPY_DST);
     device.queue.writeBuffer(destination,0,data);
     return destination;
   };
   const module=device.createShaderModule({code:exteriorGpuShader});
   const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'sampleGrid'}});
   const output=buffer(byteCount,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
   const readback=buffer(byteCount,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
   const buffers=[upload(config,GPUBufferUsage.UNIFORM),upload(packed.faces,GPUBufferUsage.STORAGE),
     upload(packed.bins,GPUBufferUsage.STORAGE),output];
   const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
     entries:buffers.map((buffer,binding)=>({binding,resource:{buffer}}))});
   const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
   pass.setPipeline(pipeline);
   pass.setBindGroup(0,group);
   pass.dispatchWorkgroups(Math.ceil(layer*nz/64));
   pass.end();
   encoder.copyBufferToBuffer(output,0,readback,0,byteCount);
   device.queue.submit([encoder.finish()]);
   await readback.mapAsync(GPUMapMode.READ);
   values=new Float32Array(readback.getMappedRange().slice(0));
   readback.unmap();
 }finally{
   try{
     const error=await device.popErrorScope();
     if(error)throw new Error(error.message);
   }finally{device.destroy()}
 }
 for(let i=0;i<values.length;i++)values[i]*=cell;
 return values;
}
