근경과 원경의 디테일을 보존하면서 대규모 월드를 포토리얼리스틱하게 렌더링하기 위한 기술 목록입니다.

### **1. 확률적 렌더링 및 샘플링**

- Blue Noise Sampling
- Spatiotemporal Blue Noise (STBN)
- Stochastic Rendering
- Stochastic Shading
- Hashed Alpha Testing
- Stochastic Alpha Testing
- Stochastic Texture Sampling
- Importance Sampling

### **2. 미세 표면 및 재질 표현**

- Specular Glint Rendering
- Microfacet BRDF
- Procedural Microgeometry
- Procedural Microdetail
- Detail Normal Mapping
- Detail Texture Mapping
- Normal Distribution Function (NDF)
- Appearance Prefiltering
- Material LOD

### **3. 서브픽셀 디테일 보존**

- Subpixel Detail Preservation
- Alpha Coverage Preservation
- Alpha Coverage Mipmap
- Alpha-to-Coverage
- Normal Distribution Filtering
- Specular Anti-Aliasing
- Toksvig Filtering
- LEAN Mapping
- LEADR Mapping
- Anisotropic Filtering

### **4. 적응형 지오메트리 표현**

- Continuous LOD (CLOD)
- Hierarchical LOD (HLOD)
- Cluster-based LOD
- Screen Space Error (SSE)
- Progressive Mesh
- Virtualized Geometry
- Meshlet Rendering
- Octahedral Impostor
- Depth Impostor
- Sparse Voxel Octree (SVO)
- Point-based Rendering
- Surfel Rendering
- Gaussian Splatting
- Aggregate Geometry

### **5. 대규모 월드 및 터레인**

- Geometry Clipmap
- Texture Clipmap
- Virtual Texturing
- Sparse Virtual Texturing
- Geometry Streaming
- Spatial Hierarchical Streaming
- Camera-relative Rendering
- Floating Origin
- Stochastic Texture Tiling
- Texture Bombing
- Distance-based Material Blending
- Procedural Vegetation Distribution

### **6. GPU 기반 최적화**

- GPU-driven Rendering
- GPU Instancing
- GPU Frustum Culling
- Hierarchical Occlusion Culling
- Hierarchical Z-Buffer (Hi-Z)
- GPU LOD Selection
- Indirect Drawing
- Compute-based Rasterization
- Visibility Buffer
- GPU-driven Work Compaction

### **7. 시간축 안정화 및 복원**

- Temporal Anti-Aliasing (TAA)
- Temporal Accumulation
- Temporal Reprojection
- Temporal Super Resolution (TSR)
- Motion Vector
- History Rejection
- Variance Clipping
- Stochastic LOD Transition
- Dithered LOD Crossfade
- Geomorphing

### **8. 원경 및 대기 표현**

- Atmospheric Scattering
- Rayleigh Scattering
- Mie Scattering
- Aerial Perspective
- Volumetric Fog
- Height Fog
- Hierarchical Shadow LOD
- Cascaded Shadow Maps
- Virtual Shadow Maps
- Distance Field Shadows

이 중에서 특히 말씀하신 **원경의 자연스러운 자글거림과 미세한 디테일 보존**에 직접적으로 관련된 핵심 기술은 다음 12가지입니다.

| 기술                            | 우선순위 |
| ----------------------------- | ---- |
| Blue Noise Sampling           | P0   |
| Hashed Alpha Testing          | P0   |
| Alpha Coverage Preservation   | P0   |
| Appearance Prefiltering       | P0   |
| Screen Space Error            | P0   |
| Continuous LOD                | P0   |
| Stochastic Shading            | P1   |
| Specular Glint Rendering      | P1   |
| Procedural Microgeometry      | P1   |
| Normal Distribution Filtering | P1   |
| Spatiotemporal Blue Noise     | P1   |
| Temporal Accumulation         | P1   |

우선순위는 Everlight의 현재 구현 상태가 아닌 목표 아키텍처를 기준으로 선정했습니다. 전체 기술을 모두 도입할 필요는 없으며, 일부는 서로 대체하거나 보완하는 관계입니다.
