/**
 * A simulated `machine` module for the MicroPython WASM sim — epic #267.
 * =============================================================================
 *
 * The official `@micropython/micropython-webassembly-pyscript` port has NO
 * `machine` module (no hardware), so `from machine import Pin` — the very first
 * line of almost every MicroPython lesson — raises `ImportError`. That's a broken
 * first experience for a Chromebook classroom (and the desktop sim too).
 *
 * This Python is `runPython`'d once, right after the interpreter boots, to build a
 * fake `machine` module and register it in `sys.modules`. The peripherals are
 * no-ops with plausible behaviour: `Pin` remembers its value + on/off/toggle,
 * `PWM` accepts freq/duty, `ADC.read_u16()` returns a gently varying value (so
 * "plot a sensor" is interesting), `I2C.scan()` is empty, etc. Enough for intro
 * code to RUN. It's wrapped in a function so it doesn't leave names in the REPL
 * globals, only `sys.modules['machine']`.
 */
export const SIM_MACHINE_PY = `
def __snakie_install_machine():
    import sys, math, time
    # MicroPython's minimal types module has no ModuleType, so use a class as the
    # module namespace -- sys.modules can hold any object with the right attrs.
    class _machine_ns:
        pass
    m = _machine_ns

    # Pin watching (#1318): a host that wants to draw live pin states sets
    # machine._watch to a function (kind, pin, value). None costs one lookup.
    m._watch=None
    def _tell(kind, pin, value):
        w=m._watch
        if w:
            try: w(kind, pin, value)
            except Exception: pass

    class Pin:
        IN=0; OUT=1; OPEN_DRAIN=2
        PULL_UP=1; PULL_DOWN=2; PULL_HOLD=4
        IRQ_RISING=1; IRQ_FALLING=2
        def __init__(self, id, mode=-1, pull=-1, value=None):
            self.id=id; self._mode=mode; self._pull=pull
            self._v=1 if value else 0
            if mode==1 or value is not None: _tell('p', id, self._v)
        def init(self, mode=-1, pull=-1, value=None):
            if value is not None: self._set(value)
        def _set(self, v):
            self._v=1 if v else 0
            _tell('p', self.id, self._v)
        def value(self, v=None):
            if v is None: return self._v
            self._set(v)
        def on(self): self._set(1)
        def off(self): self._set(0)
        def high(self): self._set(1)
        def low(self): self._set(0)
        def toggle(self): self._set(self._v^1)
        def irq(self, *a, **k): return None
        def __call__(self, v=None): return self.value(v)
    m.Pin=Pin

    class Signal(Pin):
        def __init__(self, pin, invert=False, **k):
            super().__init__(getattr(pin,'id',pin)); self._inv=invert

    class PWM:
        def __init__(self, dest, freq=None, duty_u16=None, duty_ns=None):
            self._pin=dest; self._id=getattr(dest,'id',dest)
            self._freq=freq or 0; self._duty=duty_u16 or 0
            if duty_ns is not None: self.duty_ns(duty_ns)
            else: _tell('w', self._id, self._duty)
        def freq(self, f=None):
            if f is None: return self._freq
            self._freq=f
        def duty_u16(self, d=None):
            if d is None: return self._duty
            self._duty=max(0, min(65535, int(d)))
            _tell('w', self._id, self._duty)
        def duty_ns(self, d=None):
            if d is None: return (self._duty*1000000000)//(65535*self._freq) if self._freq else 0
            if self._freq: self._duty=min(65535, (d*self._freq*65535)//1000000000)
            _tell('w', self._id, self._duty)
        def duty(self, d=None):
            # 10-bit duty (0..1023), as on the ESP8266 and older ports.
            if d is None: return (self._duty*1023+32767)//65535
            self._duty=max(0, min(65535, (int(d)*65535+511)//1023))
            _tell('w', self._id, self._duty)
        def init(self, *a, **k): pass
        def deinit(self):
            self._duty=0
            _tell('w', self._id, 0)
    m.PWM=PWM

    class ADC:
        CORE_TEMP=4
        def __init__(self, pin, **k): self._pin=pin
        def read_u16(self):
            # gently varying so a plotted "sensor" moves
            return int(32768 + 24000*math.sin(time.ticks_ms()/700.0)) & 0xFFFF
        def read_uv(self): return self.read_u16()*50
        def read(self): return self.read_u16()>>4
    m.ADC=ADC

    class _Bus:
        def __init__(self, *a, **k): pass
        def scan(self): return []
        def readfrom(self, addr, n, *a): return bytes(n)
        def readfrom_into(self, addr, buf, *a): return None
        def writeto(self, addr, buf, *a): return len(buf) if hasattr(buf,'__len__') else 0
        def readfrom_mem(self, addr, memaddr, n, *a): return bytes(n)
        def writeto_mem(self, addr, memaddr, buf, *a): return None
        def read(self, n=1, *a): return bytes(n)
        def write(self, buf, *a): return None
        def init(self, *a, **k): pass
        def deinit(self): pass
        def any(self): return 0
    m.I2C=_Bus; m.SoftI2C=_Bus; m.SPI=_Bus; m.SoftSPI=_Bus

    # A UART with virtual Feetech bus servos (STS3215 and family) on the end
    # of it, IDs 1 to 32: they answer ping, read and write like the real ones
    # and arrive at once wherever they are sent. Without them a bus-servo
    # program stops at its first move with "No answer from servo" and can't
    # be tried on the virtual board at all. Anything else written is dropped.
    class UART(_Bus):
        def __init__(self, *a, **k):
            self._rx=b''; self._servos={}
        def _reg(self, sid):
            r=self._servos.get(sid)
            if r is None:
                # centred (2048), 7.4 V, 25 C, not moving
                r={5:sid, 42:0, 43:8, 56:0, 57:8, 62:74, 63:25}
                self._servos[sid]=r
            return r
        def _put(self, sid, addr, data):
            r=self._reg(sid)
            for i in range(len(data)): r[addr+i]=data[i]
            if 42 in r: r[56]=r[42]; r[57]=r.get(43, 0)
        def _answer(self, sid, params=b''):
            body=bytes((sid, len(params)+2, 0))+bytes(params)
            self._rx+=b'\\xff\\xff'+body+bytes(((~sum(body))&0xFF,))
        def write(self, buf, *a):
            buf=bytes(buf); i=0
            while i+5<len(buf)+1:
                if buf[i]!=0xFF or buf[i+1]!=0xFF: i+=1; continue
                sid=buf[i+2]; n=buf[i+3]; body=buf[i+4:i+3+n]; i+=4+n
                if len(body)<1: continue
                ins=body[0]; par=body[1:]
                if ins==0x83 and len(par)>=2:
                    step=par[1]+1
                    for j in range(2, len(par)-step+1, step):
                        if 1<=par[j]<=32: self._put(par[j], par[0], par[j+1:j+step])
                    continue
                if sid==0xFE: sid=1 if ins==1 else 0
                if not 1<=sid<=32: continue
                if ins==1: self._answer(sid)
                elif ins==2 and len(par)>=2:
                    r=self._reg(sid)
                    self._answer(sid, bytes(r.get(par[0]+k, 0) for k in range(par[1])))
                elif ins in (3, 4) and len(par)>=1:
                    self._put(sid, par[0], par[1:]); self._answer(sid)
            return len(buf)
        def any(self): return len(self._rx)
        def read(self, n=None, *a):
            if not self._rx: return None
            if n is None: n=len(self._rx)
            out=self._rx[:n]; self._rx=self._rx[n:]
            return out
        def flush(self): pass
    m.UART=UART

    class Timer:
        ONE_SHOT=0; PERIODIC=1
        def __init__(self, *a, **k): pass
        def init(self, *a, **k): pass   # callbacks don't fire on the blocking sim
        def deinit(self): pass
    m.Timer=Timer

    class RTC:
        def __init__(self, *a, **k): pass
        def datetime(self, dt=None): return (2026,1,1,3,0,0,0,0)
        def init(self, *a, **k): pass
    m.RTC=RTC

    class WDT:
        def __init__(self, *a, **k): pass
        def feed(self): pass
    m.WDT=WDT

    def freq(f=None): return 125000000 if f is None else None
    def unique_id(): return b'SNAKIEsim'
    def reset(): pass
    def soft_reset(): pass
    def disable_irq(): return 0
    def enable_irq(state=0): pass
    def idle(): pass
    def lightsleep(*a): pass
    def deepsleep(*a): pass
    def bootloader(*a): pass
    for _n,_f in (('freq',freq),('unique_id',unique_id),('reset',reset),
                  ('soft_reset',soft_reset),('disable_irq',disable_irq),
                  ('enable_irq',enable_irq),('idle',idle),('lightsleep',lightsleep),
                  ('deepsleep',deepsleep),('bootloader',bootloader)):
        setattr(m,_n,_f)

    sys.modules['machine']=m

    # neopixel (#1396): built into MicroPython on a real Pico or ESP32, missing
    # from the WASM port. Same API and GRB buffer layout as the real module, so
    # code moves to a board unchanged. write() reports each pixel whose colour
    # changed as an 'x' event ('<pin>#<index>', 0xRRGGBB) for the board picture.
    class _neopixel_ns:
        pass
    class NeoPixel:
        ORDER=(1,0,2,3)
        def __init__(self, pin, n, bpp=3, timing=1):
            self.pin=pin; self.n=n; self.bpp=bpp; self.timing=timing
            self.buf=bytearray(n*bpp)
            self._id=getattr(pin,'id',pin)
            self._sent=[None]*n
        def __len__(self): return self.n
        def __setitem__(self, i, v):
            if i<0: i+=self.n
            o=i*self.bpp
            for k in range(self.bpp): self.buf[o+self.ORDER[k]]=v[k]
        def __getitem__(self, i):
            if i<0: i+=self.n
            o=i*self.bpp
            return tuple(self.buf[o+self.ORDER[k]] for k in range(self.bpp))
        def fill(self, v):
            for i in range(self.n): self[i]=v
        def write(self):
            for i in range(self.n):
                c=self[i]
                rgb=(c[0]<<16)|(c[1]<<8)|c[2]
                if self._sent[i]!=rgb:
                    self._sent[i]=rgb
                    _tell('x', '%s#%d' % (self._id, i), rgb)
    _neopixel_ns.NeoPixel=NeoPixel
    sys.modules['neopixel']=_neopixel_ns

__snakie_install_machine()
del __snakie_install_machine
`
