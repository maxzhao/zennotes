import {
  ACESFilmicToneMapping,
  Box3,
  DirectionalLight,
  LoadingManager,
  type Material,
  type Mesh,
  type Object3D,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  type SkinnedMesh,
  Sphere,
  Texture,
  TextureLoader,
  WebGLRenderer
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { DRACOLoader, DRACO_GLTF_CONFIG } from 'three/addons/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

// Native previews run in the host document. A model can reference sibling files,
// never the rest of the vault, another lease, remote resources or host APIs.
function bundleResource(root: URL, value: string) {
  const url = new URL(value, root)
  if (url.protocol === 'data:') return value
  if (
    url.origin !== location.origin ||
    url.username ||
    url.password ||
    !url.pathname.startsWith(root.pathname) ||
    /%2f|%5c/i.test(url.pathname)
  )
    throw new Error('Resource outside preview')
  return url.href
}

async function readModel(root: URL, src: string, signal: AbortSignal) {
  const url = bundleResource(root, src)
  const response = await fetch(url, { signal, credentials: 'omit', redirect: 'error' })
  if (!response.ok) throw new Error('Model unavailable')
  const bytes = await response.arrayBuffer()
  signal.throwIfAborted()
  const manager = new LoadingManager()
  signal.addEventListener('abort', () => manager.abort(), { once: true })
  let missing = false
  manager.onError = () => {
    missing = true
  }
  manager.setURLModifier((value) => {
    // GLTFLoader creates temporary blob URLs for images embedded in a GLB.
    if (value.startsWith('blob:')) return value
    return bundleResource(root, value)
  })
  // The decoder is executable code. Only use the app's own versioned assets,
  // never a decoder path provided by the model or the bundle.
  const draco = new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG).setWorkerLimit(2)
  const loader = new GLTFLoader(manager).setDRACOLoader(draco)
  const base = new URL('.', url)
  loader.register((parser) => {
    // Validate before decoding: Three treats some failed textures as optional.
    for (const resource of [...(parser.json.buffers ?? []), ...(parser.json.images ?? [])]) {
      if (resource.uri != null) bundleResource(root, new URL(resource.uri, base).href)
    }
    // Host CSP allows blob/data images via img-src but not fetch(data:...).
    parser.textureLoader = new TextureLoader(manager)
    const loadBuffer = parser.loadBuffer.bind(parser)
    parser.loadBuffer = async (index) => {
      const uri = parser.json.buffers[index].uri
      if (!uri?.startsWith('data:')) return loadBuffer(index)
      const encoded = /^data:[^,]*;base64,(.*)$/is.exec(uri)
      if (!encoded) throw new Error('Invalid glTF buffer')
      return Uint8Array.from(atob(encoded[1]), (c) => c.charCodeAt(0)).buffer
    }
    return { name: 'ZenBundleResources' }
  })
  try {
    const model = await loader.parseAsync(bytes, base.href)
    const dispose = () => model.scenes.forEach(disposeModel)
    if (signal.aborted || missing) {
      dispose()
      throw new Error('Incomplete model')
    }
    signal.addEventListener('abort', dispose, { once: true })
    return model.scene
  } finally {
    draco.dispose()
  }
}

function disposeModel(root: Object3D) {
  const materials = new Set<Material>()
  root.traverse((node) => {
    const mesh = node as Mesh
    mesh.geometry?.dispose()
    if (Array.isArray(mesh.material)) mesh.material.forEach((m) => materials.add(m))
    else if (mesh.material) materials.add(mesh.material)
    if ((node as SkinnedMesh).isSkinnedMesh) (node as SkinnedMesh).skeleton.dispose()
  })
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof Texture) value.dispose()
    material.dispose()
  }
}

export async function showModel(
  canvas: HTMLCanvasElement,
  root: string,
  src: string,
  signal: AbortSignal
) {
  const context = canvas.getContext('webgl2', { antialias: true, alpha: true })
  if (!context) return null
  const renderer = new WebGLRenderer({ canvas, context, alpha: true })
  signal.addEventListener(
    'abort',
    () => {
      renderer.dispose()
      renderer.forceContextLoss()
    },
    { once: true }
  )
  const model = await readModel(new URL(root, location.href), src, signal)
  signal.throwIfAborted()
  const { center, radius } = new Box3().setFromObject(model).getBoundingSphere(new Sphere())
  if (!Number.isFinite(radius) || radius <= 0) throw new Error('Empty model')

  const scene = new Scene()
  const camera = new PerspectiveCamera(35, 1, radius / 1000, radius * 200)
  const controls = new OrbitControls(camera, canvas)
  controls.minDistance = radius * 0.1
  controls.maxDistance = radius * 80
  signal.addEventListener('abort', () => controls.dispose(), { once: true })

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.toneMapping = ACESFilmicToneMapping
  const room = new RoomEnvironment()
  const pmrem = new PMREMGenerator(renderer)
  try {
    const studio = pmrem.fromScene(room, 0.04)
    scene.environment = studio.texture
    signal.addEventListener('abort', () => studio.dispose(), { once: true })
  } finally {
    room.dispose()
    pmrem.dispose()
  }
  const key = new DirectionalLight(0xfff5e8, 1.7)
  key.position.set(3, 5, 4)
  scene.add(model, key)

  // Draw only after camera or layout changes. A static preview has no frame loop.
  const draw = () => renderer.render(scene, camera)
  const fit = () => {
    const halfFov = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * Math.min(1, camera.aspect))
    const distance = (radius * 1.06) / Math.sin(halfFov)
    controls.target.copy(center)
    camera.position.set(0.32, 0.17, 1).setLength(distance).add(center)
    controls.update()
    draw()
  }
  let initialized = false
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = canvas
    if (!width || !height) return
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    if (!initialized) fit()
    else draw()
    initialized = true
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  controls.addEventListener('change', draw)
  signal.addEventListener(
    'abort',
    () => {
      observer.disconnect()
      controls.removeEventListener('change', draw)
    },
    { once: true }
  )
  resize()
  return fit
}
