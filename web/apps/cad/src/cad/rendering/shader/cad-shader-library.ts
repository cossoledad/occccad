import { CATIA_VISUAL_THEME } from "../cad-visual-theme";
import * as THREE from "three";
import {EDGE_OCCLUSION_GLSL} from "../surface-depth-pass";

export type CadShaderProgramID =
  | "cad.background"
  | "cad.surface"
  | "cad.edge"
  | "cad.point"
  | "cad.datum.plane"
  | "cad.datum.line"
  | "cad.constraint.glyph"
  | "cad.manipulator.line"
  | "cad.manipulator.glyph"
  | "cad.overlay.line"
  | "cad.overlay.solid";

export type CadShaderDefinition = {
  uniforms: Record<string, THREE.IUniform>;
  vertexShader: string;
  fragmentShader: string;
  transparent?: boolean;
  depthTest?: boolean;
  depthWrite?: boolean;
  side?: THREE.Side;
  vertexColors?: boolean;
};

const sectionUniforms = () => ({
  uSectionEnabled: { value: false },
  uSectionPlane: { value: new THREE.Vector4(0, 0, 1, 0) },
});

const sectionFragment = `
  uniform bool uSectionEnabled;
  uniform vec4 uSectionPlane;
  void applyCadSection() {
    if (uSectionEnabled && dot(vec4(vWorldPosition, 1.0), uSectionPlane) > 0.0) discard;
  }
`;

/** Central registry for all application-owned GLSL programs. */
export class CadShaderLibrary {
  private readonly definitions = new Map<CadShaderProgramID, CadShaderDefinition>();

  constructor() { this.registerBuiltins(); }

  register(id: CadShaderProgramID, definition: CadShaderDefinition): void {
    this.definitions.set(id, definition);
  }

  createMaterial(id: CadShaderProgramID, values: Record<string, unknown> = {}): THREE.ShaderMaterial {
    const definition = this.definitions.get(id);
    if (!definition) throw new Error(`CAD shader is not registered: ${id}`);
    const uniforms = THREE.UniformsUtils.clone(definition.uniforms);
    for (const [name, value] of Object.entries(values)) {
      if (uniforms[name]) uniforms[name].value = value;
    }
    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: definition.vertexShader,
      fragmentShader: definition.fragmentShader,
      ...(definition.transparent === undefined ? {} : { transparent: definition.transparent }),
      ...(definition.depthTest === undefined ? {} : { depthTest: definition.depthTest }),
      ...(definition.depthWrite === undefined ? {} : { depthWrite: definition.depthWrite }),
      ...(definition.side === undefined ? {} : { side: definition.side }),
      ...(definition.vertexColors === undefined ? {} : { vertexColors: definition.vertexColors }),
      toneMapped: false,
    });
    material.userData.cadShaderProgram = id;
    return material;
  }

  private registerBuiltins(): void {
    this.register("cad.datum.plane", {
      uniforms: {
        uColor: { value: new THREE.Color() }, uSelectedColor: { value: new THREE.Color() },
        uSelected: { value: 0 }, uOpacity: { value: 0.2 },
      },
      vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader: `
        uniform vec3 uColor;uniform vec3 uSelectedColor;uniform float uSelected;uniform float uOpacity;varying vec2 vUv;
        void main(){float border=1.0-smoothstep(0.0,0.075,min(min(vUv.x,vUv.y),min(1.0-vUv.x,1.0-vUv.y)));
          vec3 color=mix(uColor,uSelectedColor,uSelected);gl_FragColor=vec4(color,mix(uOpacity,0.92,border));
          #include <colorspace_fragment>}
      `,
      transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    });

    this.register("cad.datum.line", {
      uniforms: { uColor: { value: new THREE.Color() }, uSelectedColor: { value: new THREE.Color() }, uSelected: { value: 0 },
        uDashed: { value: 0 }, uDashCount: { value: 7 } },
      vertexShader: `attribute float lineDistance;varying float vLineDistance;
        void main(){vLineDistance=lineDistance;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader: `uniform vec3 uColor;uniform vec3 uSelectedColor;uniform float uSelected;uniform float uDashed;uniform float uDashCount;
        varying float vLineDistance;void main(){if(uDashed>0.5&&fract(vLineDistance*uDashCount)>0.62)discard;
        gl_FragColor=vec4(mix(uColor,uSelectedColor,uSelected),1.0);#include <colorspace_fragment>}`,
      transparent: true, depthTest: false, depthWrite: false,
    });

    this.register("cad.manipulator.glyph", {
      uniforms: { uColor: { value: new THREE.Color(1, 1, 1) }, uActive: { value: 0 }, uActiveColor: { value: new THREE.Color(CATIA_VISUAL_THEME.navigation) } },
      vertexShader: `
        varying vec2 vGlyphPosition;
        void main() {
          vGlyphPosition = position.xy;
          vec4 center = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vec2 scale = vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz));
          center.xy += position.xy * scale;
          gl_Position = projectionMatrix * center;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uActive; uniform vec3 uActiveColor;
        varying vec2 vGlyphPosition;
        void main() {
          vec2 p=vGlyphPosition;
          float distanceField=abs(length(p)-0.30)-0.055;
          float aa=max(fwidth(distanceField),0.004);
          float alpha=1.0-smoothstep(-aa,aa,distanceField);
          if(alpha<=0.0)discard;
          vec3 color=mix(uColor,uActiveColor,clamp(uActive,0.0,1.0));
          gl_FragColor=vec4(color,alpha);
          #include <colorspace_fragment>
        }
      `,
      transparent: true, depthTest: false, depthWrite: false,
    });

    this.register("cad.manipulator.line", {
      uniforms: { uColor: { value: new THREE.Color(1, 1, 1) }, uActive: { value: 0 }, uActiveColor: { value: new THREE.Color(CATIA_VISUAL_THEME.navigation) } },
      vertexShader: `void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader: `
        uniform vec3 uColor; uniform float uActive; uniform vec3 uActiveColor;
        void main(){gl_FragColor=vec4(mix(uColor,uActiveColor,clamp(uActive,0.0,1.0)),1.0);
        #include <colorspace_fragment>}
      `,
      transparent: true, depthTest: false, depthWrite: false,
    });

    this.register("cad.background", {
      uniforms: {
        uTop: { value: new THREE.Color() },
        uBottom: { value: new THREE.Color() },
        uVignette: { value: 0.12 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.999, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uBottom;
        uniform float uVignette;
        varying vec2 vUv;
        void main() {
          // Screen-space endpoints stay predictable while orbiting the model.
          vec3 color = mix(uBottom, uTop, smoothstep(0.0, 1.0, vUv.y));
          vec2 centered = vUv - 0.5;
          color *= 1.0 - dot(centered, centered) * uVignette;
          // Stable subpixel dithering prevents banding without animated noise.
          float noise = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
          color += noise / 1024.0;
          gl_FragColor = vec4(color, 1.0);
          #include <colorspace_fragment>
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.register("cad.surface", {
      uniforms: {
        uBaseColor: { value: new THREE.Color() },
        uSelectedColor: { value: new THREE.Color() },
        uSelected: { value: 0 },
        ...sectionUniforms(),
      },
      vertexShader: `
        varying vec3 vViewNormal;
        varying vec3 vViewPosition;
        varying vec3 vWorldPosition;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vec4 view = viewMatrix * world;
          vWorldPosition = world.xyz;
          vViewPosition = view.xyz;
          vViewNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * view;
        }
      `,
      fragmentShader: `
        uniform vec3 uBaseColor;
        uniform vec3 uSelectedColor;
        uniform float uSelected;
        varying vec3 vViewNormal;
        varying vec3 vViewPosition;
        ${sectionFragment}
        void main() {
          applyCadSection();
          vec3 n = normalize(vViewNormal);
          vec3 viewDir = normalize(-vViewPosition);
          vec3 key = normalize(vec3(-0.35, 0.48, 0.80));
          vec3 fill = normalize(vec3(0.65, -0.20, 0.45));
          float diffuse = max(dot(n, key), 0.0) * 0.54 + max(dot(n, fill), 0.0) * 0.14;
          float rim = pow(1.0 - max(dot(n, viewDir), 0.0), 2.6) * 0.16;
          vec3 halfVector = normalize(key + viewDir);
          float specular = pow(max(dot(n, halfVector), 0.0), 42.0) * 0.22;
          vec3 base = mix(uBaseColor, uSelectedColor, uSelected * 0.42);
          vec3 color = base * (0.48 + diffuse) + vec3(rim + specular);
          gl_FragColor = vec4(color, 1.0);
          #include <colorspace_fragment>
        }
      `,
      side: THREE.DoubleSide,
    });

    this.register("cad.edge", {
      uniforms: {
        uColor: { value: new THREE.Color() },
        uSelectedColor: { value: new THREE.Color() },
        uSelected: { value: 0 },
        uOpacity: { value: 1 },
        ...sectionUniforms(),
      },
      vertexShader: `
        varying vec3 vWorldPosition;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorldPosition = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform vec3 uSelectedColor;
        uniform float uSelected;
        uniform float uOpacity;
        varying vec3 vWorldPosition;
        ${sectionFragment}
        ${EDGE_OCCLUSION_GLSL}
        void main() {
          applyCadSection();
          gl_FragColor = vec4(mix(uColor, uSelectedColor, uSelected), uOpacity * cadEdgeVisibility());
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
    });

    this.register("cad.point", {
      uniforms: {
        uColor: { value: new THREE.Color() },
        uSelectedColor: { value: new THREE.Color() },
        uSelected: { value: 0 },
        uOpacity:{value:1},
        uPointSize: { value: 5 },
        uMarkerShape:{value:0},uCenterRadius:{value:.27},uCenterColor:{value:new THREE.Color()},
        ...sectionUniforms(),
      },
      vertexShader: `
        uniform float uPointSize;
        varying vec3 vWorldPosition;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorldPosition = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
          gl_PointSize = uPointSize;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform vec3 uSelectedColor;
        uniform float uSelected;
        uniform float uOpacity;
        uniform float uMarkerShape;
        uniform float uCenterRadius;
        uniform vec3 uCenterColor;
        varying vec3 vWorldPosition;
        ${sectionFragment}
        void main() {
          applyCadSection();
          vec2 p = gl_PointCoord - 0.5;
          float diagonal = min(abs(p.x - p.y), abs(p.x + p.y));
          float aa = max(fwidth(diagonal), 0.01);
          float alpha = (1.0 - smoothstep(0.065-aa, 0.065+aa, diagonal))
            * (1.0 - smoothstep(0.42, 0.5, max(abs(p.x), abs(p.y))));
          float dotAlpha=uMarkerShape>0.5?1.0-smoothstep(uCenterRadius-fwidth(length(p)),uCenterRadius+fwidth(length(p)),length(p)):0.0;
          alpha=uMarkerShape>1.5?1.0-smoothstep(0.40-fwidth(length(p)),0.40+fwidth(length(p)),length(p)):max(alpha,dotAlpha);
          if (uMarkerShape<2.5 && alpha < 0.01) discard;
          vec3 color=mix(uColor,uSelectedColor,uSelected);
          float rim=smoothstep(0.40-uCenterRadius-fwidth(length(p))*0.5,0.40-uCenterRadius+fwidth(length(p))*0.5,length(p));
          color=mix(color,uCenterColor,uMarkerShape>1.5?rim:dotAlpha);
          if(uMarkerShape>3.5){
            float radius = length(p);
            float edge = max(fwidth(radius), 0.01);
            alpha = 1.0 - smoothstep(0.057 - edge, 0.057 + edge, abs(radius - 0.35));
            if (alpha < 0.01) discard;
            color = mix(uColor, uSelectedColor, uSelected);
          } else if(uMarkerShape>2.5){
            // A thin dark silhouette keeps the white cross legible on a sheet.
            float extent=1.0-smoothstep(0.40,0.48,max(abs(p.x),abs(p.y)));
            float inner=1.0-smoothstep(0.065-aa,0.065+aa,diagonal);
            alpha=(1.0-smoothstep(0.15-aa,0.15+aa,diagonal))*extent;
            color=mix(uCenterColor,mix(uColor,uSelectedColor,uSelected),inner);
            if(alpha<0.01)discard;
          }
          gl_FragColor = vec4(color, alpha*uOpacity);
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
    });

    this.register("cad.constraint.glyph", {
      uniforms: {
        uColor: { value: new THREE.Color() },
        uSelectedColor: { value: new THREE.Color() },
        uSelected: { value: 0 },
        uGlyph: { value: 0 },
        uPointSize: { value: 17 },
      },
      vertexShader: `
        uniform float uPointSize;
        void main() {
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = uPointSize;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform vec3 uSelectedColor;
        uniform float uSelected;
        uniform float uGlyph;
        float segmentDistance(vec2 p, vec2 a, vec2 b) {
          vec2 ab = b - a;
          float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 0.0001), 0.0, 1.0);
          return length(p - (a + ab * t));
        }
        float ring(vec2 p, float radius) { return abs(length(p) - radius); }
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float d = 1.0;
          if (uGlyph < 0.5) d = min(ring(p, 0.24), length(p));
          else if (uGlyph < 1.5) d = min(segmentDistance(p, vec2(-0.30,-0.22),vec2(0.05,0.24)),segmentDistance(p,vec2(-0.05,-0.24),vec2(0.30,0.22)));
          else if (uGlyph < 2.5) d = min(max(abs(p.x)-0.24,abs(p.y)-0.24),min(segmentDistance(p,vec2(-0.2,-0.2),vec2(0.2,0.2)),segmentDistance(p,vec2(-0.2,0.2),vec2(0.2,-0.2))));
          else if (uGlyph < 3.5) d = min(segmentDistance(p,vec2(-0.32,0.0),vec2(0.32,0.0)),min(segmentDistance(p,vec2(-0.22,-0.16),vec2(-0.22,0.16)),segmentDistance(p,vec2(0.22,-0.16),vec2(0.22,0.16))));
          else if (uGlyph < 4.5) d = min(segmentDistance(p,vec2(0.0,-0.32),vec2(0.0,0.32)),min(segmentDistance(p,vec2(-0.16,-0.22),vec2(0.16,-0.22)),segmentDistance(p,vec2(-0.16,0.22),vec2(0.16,0.22))));
          else if (uGlyph < 5.5) d = min(segmentDistance(p,vec2(-0.24,0.26),vec2(-0.24,-0.20)),segmentDistance(p,vec2(-0.24,-0.20),vec2(0.25,-0.20)));
          else if (uGlyph < 6.5) d = min(ring(p-vec2(0.0,0.06),0.22),segmentDistance(p,vec2(-0.34,-0.18),vec2(0.34,-0.18)));
          else if (uGlyph < 7.5) d = min(segmentDistance(p,vec2(-0.28,-0.10),vec2(0.28,-0.10)),segmentDistance(p,vec2(-0.28,0.10),vec2(0.28,0.10)));
          else if (uGlyph < 8.5) d = min(segmentDistance(p,vec2(-0.34,0.0),vec2(0.34,0.0)),min(segmentDistance(p,vec2(-0.34,0.0),vec2(-0.20,0.12)),segmentDistance(p,vec2(0.34,0.0),vec2(0.20,-0.12))));
          else if (uGlyph < 9.5) d = min(segmentDistance(p,vec2(-0.28,-0.24),vec2(0.28,0.24)),min(segmentDistance(p,vec2(-0.28,-0.24),vec2(-0.12,-0.20)),segmentDistance(p,vec2(0.28,0.24),vec2(0.12,0.20))));
          else if (uGlyph < 10.5) d = min(ring(p,0.25),segmentDistance(p,vec2(0.0,0.0),vec2(0.28,0.0)));
          else if (uGlyph < 11.5) d = min(ring(p,0.25),segmentDistance(p,vec2(-0.28,-0.28),vec2(0.28,0.28)));
          else if (uGlyph < 12.5) d = min(segmentDistance(p,vec2(-0.30,-0.22),vec2(0.0,0.0)),min(segmentDistance(p,vec2(0.0,0.0),vec2(0.30,-0.22)),ring(p-vec2(0.0,-0.22),0.24)));
          else if (uGlyph < 13.5) d = min(ring(p,0.28),ring(p,0.14));
          else if (uGlyph < 14.5) d = min(segmentDistance(p,vec2(-0.32,0.0),vec2(0.32,0.0)),length(p));
          else if (uGlyph < 15.5) d = min(min(segmentDistance(p,vec2(-0.28,-0.20),vec2(0.0,0.26)),segmentDistance(p,vec2(0.0,0.26),vec2(0.28,-0.20))),length(p));
          else if (uGlyph < 16.5) d = min(segmentDistance(p,vec2(0.0,-0.36),vec2(0.0,0.36)),min(length(p-vec2(-0.24,0.0)),length(p-vec2(0.24,0.0))));
          else if (uGlyph < 17.5) d = min(segmentDistance(p,vec2(-0.30,0.00),vec2(-0.08,-0.22)),segmentDistance(p,vec2(-0.08,-0.22),vec2(0.32,0.25)));
          else if (uGlyph < 18.5) d = min(ring(p,0.29),min(segmentDistance(p,vec2(0.0,0.0),vec2(0.0,0.18)),segmentDistance(p,vec2(0.0,0.0),vec2(0.16,-0.10))));
          else if (uGlyph < 19.5) d = min(segmentDistance(p,vec2(0.0,-0.30),vec2(0.0,0.12)),length(p-vec2(0.0,0.30)));
          else d = min(segmentDistance(p,vec2(-0.28,-0.28),vec2(0.28,0.28)),segmentDistance(p,vec2(-0.28,0.28),vec2(0.28,-0.28)));
          float alpha = 1.0 - smoothstep(0.022, 0.052, d);
          if (alpha < 0.02) discard;
          gl_FragColor = vec4(mix(uColor, uSelectedColor, uSelected), alpha);
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });

    const overlayVertex = `
      attribute float intensity;
      varying float vIntensity;
      void main() {
        vIntensity = intensity;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;
    this.register("cad.overlay.line", {
      uniforms: {
        uColor: { value: new THREE.Color() },
        uHighlight: { value: new THREE.Color() },
        uOpacity: { value: 1 },
      },
      vertexShader: overlayVertex,
      fragmentShader: `
        uniform vec3 uColor;
        uniform vec3 uHighlight;
        uniform float uOpacity;
        varying float vIntensity;
        void main() {
          gl_FragColor = vec4(mix(uColor, uHighlight, vIntensity), uOpacity);
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });

    this.register("cad.overlay.solid", {
      uniforms: {
        uColor: { value: new THREE.Color() },
        uHighlight: { value: new THREE.Color() },
      },
      vertexShader: `
        varying vec3 vNormal;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform vec3 uHighlight;
        varying vec3 vNormal;
        void main() {
          float light = 0.35 + max(dot(normalize(vNormal), normalize(vec3(-0.4, 0.6, 0.7))), 0.0) * 0.65;
          gl_FragColor = vec4(mix(uColor, uHighlight, light * 0.45) * light, 1.0);
          #include <colorspace_fragment>
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
  }
}
