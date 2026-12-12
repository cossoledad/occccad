import type { GraphicProperties } from "../../types";
import * as THREE from "three";
import { CATIA_VISUAL_THEME, type CadVisualTheme } from "./cad-visual-theme";
import { CadShaderLibrary } from "./shader/cad-shader-library";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import {SurfaceDepthPass} from "./surface-depth-pass";
import {SKETCH_ELEMENT_STYLE} from './sketch-feedback-style';
import {studioMaterial} from '../../design/visual-tokens';

export class CadMaterialFactory {
  readonly surfaceDepth=new SurfaceDepthPass();
  private readonly sectionLines=new Set<LineMaterial>();
  private readonly sketchTint=new THREE.Color();
  private readonly lineClippingPlane=new THREE.Plane();
  private readonly sectionEnabled: THREE.IUniform<boolean> = { value: false };
  private readonly sectionPlane: THREE.IUniform<THREE.Vector4> = { value: new THREE.Vector4(0, 0, 1, 0) };

  constructor(readonly shaders: CadShaderLibrary, readonly theme:CadVisualTheme = CATIA_VISUAL_THEME) {}

  surface(color: number = this.theme.surface, properties:GraphicProperties={}): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({
      color, roughness: properties.roughness??this.theme.surfaceRoughness, metalness: properties.metalness??this.theme.surfaceMetalness, side: THREE.DoubleSide,
      envMapIntensity: this.theme.surfaceEnvironmentIntensity,
      wireframe: false, depthTest: true, depthWrite: (properties.opacity??1)>=1,
      opacity:properties.opacity??1,transparent:(properties.opacity??1)<1,
      polygonOffset: false,
    });
    material.userData.cadMaterial = "surface";
    material.userData.baseColor = color;
    material.userData.cadPickable=properties.pickable!==false;
    this.surfaceDepth.configureSurface(material);
    return material;
  }

  engineeringSurface(color:number,properties:GraphicProperties={}):THREE.MeshStandardMaterial {
    const material=this.surface(color,{...properties,roughness:properties.roughness??studioMaterial.sheetRoughness,metalness:properties.metalness??0});
    material.shadowSide=THREE.DoubleSide;
    return material;
  }

  edge(color: number = this.theme.edge): THREE.ShaderMaterial {
    const material=this.withSharedCadUniforms(this.shaders.createMaterial("cad.edge", {
      uColor: new THREE.Color(color),
      uSelectedColor: new THREE.Color(this.theme.selected),
    }));
    Object.assign(material.uniforms,this.surfaceDepth.uniforms);return material;
  }

  point(color: number = this.theme.edge, size = 5, depthTest = true): THREE.ShaderMaterial {
    const material = this.withSharedCadUniforms(this.shaders.createMaterial("cad.point", {
      uColor: new THREE.Color(color), uSelectedColor: new THREE.Color(this.theme.selected), uPointSize: size,
    }));
    material.userData.cssPointSize = size;
    material.depthTest = depthTest;
    if (!depthTest) material.depthWrite = false;
    return material;
  }

  /** Solid topology uses a round marker; sketch crosses keep their own contract. */
  topologyPoint(color: number = this.theme.vertex, size = 4.5, depthTest = true): THREE.ShaderMaterial {
    const material = this.point(color, size, depthTest);
    material.uniforms.uMarkerShape.value = 2;
    material.uniforms.uCenterRadius.value = .55/size;
    material.uniforms.uCenterColor.value.setHex(this.theme.edge);
    material.depthWrite = false;
    return material;
  }

  /** Independent engineering points are outlined white crosses, in CSS pixels. */
  engineeringPoint(depthTest = true): THREE.ShaderMaterial {
    const material = this.point(this.theme.engineeringPoint, 11, depthTest);
    material.uniforms.uMarkerShape.value = 3;
    material.uniforms.uCenterColor.value.setHex(0x1b2530);
    material.depthWrite = false;
    return material;
  }

  datumPlane(color: number): THREE.ShaderMaterial {
    return this.shaders.createMaterial("cad.datum.plane", {
      uColor: new THREE.Color(color), uSelectedColor: new THREE.Color(this.theme.selected), uOpacity: this.theme.datumOpacity,
    });
  }

  /** Independent sketch points keep their centre and share the endpoint cross.
   * Endpoints/centres keep the established cross and identical stable picking. */
  sketchPoint(color:number,size:number=SKETCH_ELEMENT_STYLE.pointSize):THREE.ShaderMaterial{
    const material=this.point(color,size,false);
    material.uniforms.uMarkerShape.value=1;
    material.uniforms.uCenterRadius.value=SKETCH_ELEMENT_STYLE.pointCenterRadius/size;
    material.uniforms.uCenterColor.value.setHex(this.theme.vertex);
    return material;
  }

  datumLine(color: number, dashed = false): THREE.ShaderMaterial {
    return this.shaders.createMaterial("cad.datum.line", {
      uColor: new THREE.Color(color), uSelectedColor: new THREE.Color(this.theme.selected),
      uDashed: dashed ? 1 : 0, uDashCount: 7,
    });
  }

  constraintGlyph(glyph: number, color: number = this.theme.constraint, size = 17): THREE.ShaderMaterial {
    const material = this.shaders.createMaterial("cad.constraint.glyph", {
      uColor: new THREE.Color(color), uSelectedColor: new THREE.Color(this.theme.selected), uGlyph: glyph, uPointSize: size,
    });
    material.userData.cssPointSize = size;
    return material;
  }

  sectionLine(material:LineMaterial):void {
    this.surfaceDepth.configureLine(material);
    this.sectionLines.add(material);
    material.clippingPlanes=this.sectionEnabled.value?[this.lineClippingPlane]:null;
    material.addEventListener("dispose",()=>this.sectionLines.delete(material));
  }

  setSectionPlane(enabled: boolean, plane?: THREE.Plane): void {
    this.sectionEnabled.value = enabled;
    if(plane)this.lineClippingPlane.copy(plane);
    this.surfaceDepth.setSectionPlane(enabled,this.lineClippingPlane);
    for(const material of this.sectionLines){material.clippingPlanes=enabled?[this.lineClippingPlane]:null;material.needsUpdate=true}
    if (plane) this.sectionPlane.value.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  }

  setSelected(object: THREE.Object3D, selected: boolean): void {
    this.setInteractionState(object, selected ? "selected" : "default");
  }

  setSketchSolidContext(mesh: THREE.Mesh, tint: number | undefined): void {
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!(material instanceof THREE.MeshStandardMaterial) || material.userData.cadMaterial !== "surface"
        || material.userData.sketchContextTint === tint) continue;
      material.userData.sketchContextTint = tint;
      this.updateSurfaceColor(material);
    }
  }

  private updateSurfaceColor(material: THREE.MeshStandardMaterial): void {
    material.color.setHex(Number(material.userData.baseColor ?? this.theme.surface));
    const tint = material.userData.sketchContextTint;
    if (typeof tint === "number") material.color.lerp(this.sketchTint.setHex(tint), .36);
  }

  setInteractionState(object: THREE.Object3D, state: "default" | "hover" | "selected" | "context"): void {
    object.traverse((child) => {
      const renderable = child as THREE.Mesh | THREE.LineSegments;
      if (!("material" in renderable) || !renderable.material) return;
      const materials = Array.isArray(renderable.material) ? renderable.material : [renderable.material];
      for (const material of materials) {
        material.userData.cadInteractionState = state;
        material.userData.cadInteractionRevision = (material.userData.cadInteractionRevision ?? 0) + 1;
        if (material instanceof THREE.MeshStandardMaterial && material.userData.cadMaterial === "surface") {
          this.updateSurfaceColor(material);
          material.emissive.setHex(0x000000);material.emissiveIntensity=0;
        } else if (material instanceof LineMaterial) {
          if(material.userData.cadContour)continue;
          if(material.uniforms.uCadEdgeInteraction)material.uniforms.uCadEdgeInteraction.value=state==='default'?0:1;
          const baseColor = Number(material.userData.baseColor ?? material.color.getHex());
          material.userData.baseColor = baseColor;
          material.color.setHex(material.userData.propertyPreview?baseColor:state === "selected" ? this.theme.selected : state === "hover" ? this.theme.hover : state === "context" ? 0x6b929b : baseColor);
          material.userData.baseOpacity ??= material.opacity;
          material.userData.baseLinewidth ??= material.linewidth;
          material.opacity = state === "context" ? .5 : Number(material.userData.baseOpacity);
          const baseWidth = Number(material.userData.baseLinewidth);
          const feedbackWidth = material.userData.sketchDimensionLeader ? (state === "hover" || state === "selected" ? 1.5 : 0)
            : state === "hover" ? 4 : state === "selected" ? 3.5 : 0;
          material.linewidth = material.userData.propertyPreview || child.userData.sketchEntityOverlay
            ? baseWidth : Math.max(baseWidth, feedbackWidth);
        } else if (material instanceof THREE.ShaderMaterial) {
          const selectedUniform = material.uniforms.uSelected;
          const selectedColor = material.uniforms.uSelectedColor;
          if (selectedColor) selectedColor.value.setHex(state === "hover" ? this.theme.hover : this.theme.selected);
          if (selectedUniform) selectedUniform.value = state === "default" ? 0 : 1;
        } else if (material && "color" in material && material.color instanceof THREE.Color) {
          if (material.userData.baseColor === undefined) material.userData.baseColor = material.color.getHex();
          material.color.setHex(state === "selected" ? this.theme.selected : state === "hover" ? this.theme.hover : Number(material.userData.baseColor));
        }
      }
    });
  }

  private withSharedCadUniforms(material: THREE.ShaderMaterial): THREE.ShaderMaterial {
    if (material.uniforms.uSectionEnabled) material.uniforms.uSectionEnabled = this.sectionEnabled;
    if (material.uniforms.uSectionPlane) material.uniforms.uSectionPlane = this.sectionPlane;
    return material;
  }
}
