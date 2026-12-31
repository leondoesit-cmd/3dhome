"""Reuse the published frozen q4f16 vision tower upstream of the trainable merger."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory

import onnx
import onnxruntime as ort
import torch

from qwen_plan_export import graphs
from qwen_room_data import ROOT
from qwen_room_export import VISION, checksum


class QuantizedTower:
    def __init__(self,plan,provider='CUDAExecutionProvider',*,cpu_arena=True):
        source = Path(plan['decoder']['template'])/'onnx'/VISION
        if checksum(source)!=plan['vision']['graphSHA256']:
            raise ValueError('The published vision graph changed after inspection')
        self.identity = plan['vision']['graphSHA256']+'-pre-merger'
        graph = onnx.load(source,load_external_data=False)
        norm = next(n for n in graph.graph.node if n.name=='/model/layers.merger/merger_norm_layernorm/LayerNorm')
        self.output = norm.input[0]
        features = next(v for v in graph.graph.value_info if v.name==self.output)
        if features.type.tensor_type.elem_type!=onnx.TensorProto.FLOAT16:
            raise ValueError('Expected FP16 hidden states at the q4f16 merger input')
        del graph.graph.output[:]
        graph.graph.output.append(features)
        self.scratch = TemporaryDirectory(prefix='qwen-room-tower-',dir=ROOT/'models')
        directory = Path(self.scratch.name)
        try:
            locations = {kv.value for part in graphs(graph.graph) for tensor in part.initializer
                         for kv in tensor.external_data if kv.key=='location'}
            for location in locations:
                if Path(location).name!=location:
                    raise ValueError('Unexpected vision external data location')
                os.link(source.parent/location,directory/location)
            path = directory/'tower.onnx'
            path.write_bytes(graph.SerializeToString())
            dlls = os.environ.get('QWEN_ORT_DLL_DIRS','')
            self.dll_handles = [os.add_dll_directory(p) for p in dlls.split(os.pathsep) if p] if os.name=='nt' else []
            providers = [provider,'CPUExecutionProvider'] if provider!='CPUExecutionProvider' else [provider]
            options = ort.SessionOptions()
            options.intra_op_num_threads = 4
            options.log_severity_level = 3
            options.enable_cpu_mem_arena = cpu_arena
            self.session = ort.InferenceSession(str(path),sess_options=options,providers=providers)
            if self.session.get_providers()[0]!=provider:
                raise RuntimeError(f'Vision tower failed to initialize {provider}')
        except BaseException:
            self.session = None
            self.scratch.cleanup()
            raise

    def __call__(self,inputs):
        feeds = dict(pixel_values=inputs.pixel_values.numpy(),image_grid_thw=inputs.image_grid_thw.numpy())
        features, = self.session.run([self.output],feeds)
        return torch.from_numpy(features)

    def __enter__(self):
        return self

    def __exit__(self,*_):
        self.session = None
        for handle in self.dll_handles:
            handle.close()
        self.scratch.cleanup()
