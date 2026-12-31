const fs = require('node:fs');
const read = path => fs.readFileSync(path, 'utf8');
const react = ['react', 'react-dom'].map(name =>
  read('work/package/umd/' + name + '.production.min.js')).join('\n;\n');
const three = read('work/package/build/three.cjs');
const addons = 'work/package/examples/jsm/';
function inlineAddon(path) {
  return read(addons + path)
    .replace(/^import (\{[^}]*\}) from 'three';/m, 'const $1 = THREE;')
    .replace(/^import \{ toTrianglesDrawMode \} from .*;\r?\n/m, '')
    .replace(/^export \{[^}]*\};/m, '');
}
const loader = [
  'const {toTrianglesDrawMode} = (() => {',
  inlineAddon('utils/BufferGeometryUtils.js'),
  'return {toTrianglesDrawMode}; })();',
  inlineAddon('loaders/GLTFLoader.js')
].join('\n');
const exporter = inlineAddon('exporters/GLTFExporter.js');
const objectLoaders = ['OBJLoader','MTLLoader'].map(name=>
  'const '+name+'=(()=>{\n'+inlineAddon('loaders/'+name+'.js')+'\nreturn '+name+';})();').join('\n');
const compression = 'const fflate=(()=>{\n/*'+read(addons+'libs/fflate-license')+'*/\n'+read(addons+'libs/fflate.module.js')
    .replace(/^export \{[^}]*\};[ \t]*\r?$/gm,'').replace(/^export (?=(function|var|class|const|let) )/gm,'')+
  '\nreturn {unzlibSync,zipSync};})();\n';
const fbxLoader = compression + 'const FBXLoader=(()=>{\n'+
  'const NURBSUtils=(()=>{\n'+inlineAddon('curves/NURBSUtils.js')+
  '\nreturn {calcBSplinePoint,calcNURBSDerivatives};})();\n'+
  'const NURBSCurve=(()=>{\n'+inlineAddon('curves/NURBSCurve.js').replace(/^import .*NURBSUtils.*;\r?$/m,'')+
  '\nreturn NURBSCurve;})();\n'+
  inlineAddon('loaders/FBXLoader.js').replace(/^import .* from '\.\.\/.*';\r?$/gm,'')+
  '\nreturn FBXLoader;})();';
const simplifier = read('work/meshoptimizer/meshopt_simplifier.js')
  .replace(/^export \{ MeshoptSimplifier \};\s*$/m, '');
const manifoldPath = 'work/vendor/manifold/';
const manifold = '/* Manifold 3.2.1, Apache-2.0\n' + read(manifoldPath+'LICENSE') +
  '\nClipper2, Angus Johnson, Boost Software License\n'+read(manifoldPath+'LICENSE-Clipper2')+'*/\n'+
  'const loadManifold=(()=>{\n'+read(manifoldPath+'manifold.js').replace(/import\.meta\.url/g,'document.baseURI')
    .replace(/^export default Module;\s*$/m,'')+
  '\nlet module;return ()=>module??=Module({wasmBinary:Uint8Array.from(atob("'+
  fs.readFileSync(manifoldPath+'manifold.wasm').toString('base64')+'"),c=>c.charCodeAt(0))})'+
  '.then(instance=>{instance.setup();return instance});})();';
const script = (code,id) => (id?'<script id="'+id+'">':'<script>') + code.replace(/<\/script/gi, '<\\/script') + '</script>';
const libraries = script('/*' + read('work/package/LICENSE') + '*/\n' + react) +
  script('/*' + read('work/three-license') + '*/\nconst THREE={};\n(function(exports){\n' +
    three + '\n})(THREE);\nconst originalGLTFImages=new WeakMap();\nconst GLTFLoader=(()=>{\n' + loader + '\nreturn GLTFLoader;})();' +
    '\nconst GLTFExporter=(()=>{\n' + exporter + '\nreturn GLTFExporter;})();\n'+objectLoaders+'\n'+fbxLoader,'cube-engine') +
  script('/*' + read('work/meshoptimizer/LICENSE.md') + '*/\n' + simplifier) +
  script(manifold) +
  script('/*' + read('work/validator/LICENSE') + '\n' + read('work/validator/NOTICES') + '*/\n' +
    'const GLTFValidator=(()=>{const exports={};const previous=globalThis.exports;\n' +
    read('work/validator/gltf_validator.dart.js') + '\n' +
    'if(previous===undefined)delete globalThis.exports;else globalThis.exports=previous;return exports;})();');
const page = read('work/page.html')
  .replace('<!--LIBS-->', () => libraries)
  .replace('/* EDITOR_STYLES */', () => read('work/editor.css'))
  .replace('<!--EDITOR-->', () => ['editor.js', 'glb-validation.js', 'glb.js', 'quality.js', 'repair-plan.js', 'collision.js', 'region.js', 'curved-region.js', 'large-hole.js', 'solid-repair.js', 'exterior-gpu.js', 'exterior-repair.js', 'exterior-simplify.js', 'open-shell.js', 'simplify.js', 'mesh-commands.js', 'model-files.js', 'reference-box.js', 'reference-silhouette.js', 'reference-prism.js', 'game-asset.js', 'humanoid-rig.js', 'project.js'].map(name=>read('work/'+name)).join('\n'));
fs.writeFileSync(process.argv[2]??'outputs/Cube.html', page);
