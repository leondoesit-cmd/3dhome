"""Greedy token masking for the compact, named room JSON used during training."""
from functools import lru_cache

import interegular
import numpy as np

from vocab_scripts import B


def named_room_pattern():
    # Match UTF-8 bytes, including characters split across multiple Qwen tokens.
    continuation = r'[\x80-\xbf]'
    utf8 = (rf'[\xc2-\xdf]{continuation}|'
            rf'(?:\xe0[\xa0-\xbf]|[\xe1-\xec\xee-\xef]{continuation}|\xed[\x80-\x9f]){continuation}|'
            rf'(?:\xf0[\x90-\xbf]|[\xf1-\xf3]{continuation}|\xf4[\x80-\x8f]){continuation}{{2}}')
    escaped = r'\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})'
    name = rf'"(?:[\x20-\x21\x23-\x5b\x5d-\x7f]|{escaped}|{utf8})*"'
    coordinate = r'(?:0|[1-9][0-9]{0,2}|1000)'
    room = rf'\["[bwkldaeusox]",(?:{coordinate},){{4}}{name}\]'
    return rf'\{{"rooms":\[(?:{room}(?:,{room})*)?\]\}}'


class RoomGrammar:
    def __init__(self, tokenizer, max_tokens):
        machine = interegular.parse_pattern(named_room_pattern()).to_fsm().reduce()
        self.start = machine.initial
        self.final, = machine.finals
        self.eos = tokenizer.eos_token_id
        self.max_tokens = max_tokens
        vocab = tokenizer.get_vocab()
        special = set(tokenizer.all_special_ids)
        pieces = [(idx, bytes(B[ch] for ch in word)) for word, idx in vocab.items()
                  if idx not in special and word and all(ch in B for ch in word)]
        assert len({s for _, s in pieces if len(s) == 1}) == 256
        self.size = max(vocab.values()) + 1
        # Group the vocabulary by byte position. A transition from a grammar state
        # can then be calculated for all BPE tokens without a Python loop per token.
        ordered = sorted(pieces, key=lambda pair: len(pair[1]), reverse=True)
        self.ids = np.array([i for i, _ in ordered], dtype=np.int32)
        columns = []
        for _, piece in ordered:
            for pos, value in enumerate(piece):
                if pos == len(columns):
                    columns.append(bytearray())
                columns[pos].append(value)
        self.columns = [np.frombuffer(column, dtype=np.uint8) for column in columns]
        states = max(machine.states) + 1
        self.byte_step = np.full((states + 1, 256), -1, dtype=np.int16)
        for state, edges in machine.map.items():
            self.byte_step[state] = [edges.get(machine.alphabet.get(chr(i)), -1) for i in range(256)]
        # Each byte has its own token. Reserving shortest remaining byte distance
        # and one EOS step guarantees closure even at the generation limit.
        self.distance = np.full(states + 1, 32000, dtype=np.int16)
        self.distance[self.final] = 0
        for _ in range(states):
            updated = np.minimum(self.distance[:-1], self.distance[self.byte_step[:-1]].min(axis=1) + 1)
            if np.array_equal(updated, self.distance[:-1]):
                break
            self.distance[:-1] = updated
        self.max_distance = int(self.distance[:-1].max())
        assert self.max_distance < max_tokens
        self.reset()

    def reset(self):
        self.state = self.start
        self.prefix_length = None
        self.steps = 0

    @lru_cache(maxsize=192)
    def destinations(self, state):
        current = np.full(len(self.ids), state, dtype=np.int16)
        for column in self.columns:
            n = len(column)
            current[:n] = self.byte_step[current[:n], column]
        result = np.full(self.size, -1, dtype=np.int16)
        result[self.ids] = current
        return result

    @lru_cache(maxsize=256)
    def allowed(self, state, remaining):
        if state == self.final:
            return np.array([self.eos], dtype=np.int64)
        destinations = self.destinations(state)
        return np.flatnonzero((destinations >= 0) & (self.distance[destinations] <= remaining))

    def __call__(self, batch, prefix):
        if self.prefix_length is None:
            self.prefix_length = len(prefix)
        elif len(prefix) == self.prefix_length + self.steps + 1:
            self.state = int(self.destinations(self.state)[int(prefix[-1])])
            self.steps += 1
        else:
            raise ValueError('Unexpected decoder prefix or missing per-page grammar reset')
        assert self.state >= 0 and batch == 0
        return self.allowed(self.state, min(self.max_distance, self.max_tokens - self.steps - 2))
