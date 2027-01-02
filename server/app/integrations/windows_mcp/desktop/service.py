from itertools import count
from app.integrations.windows_mcp.watch_cursor import OVERLAY_HANDLES
from app.integrations.windows_mcp.input_gate import gate
from app.powershell_capture import strip_clixml_noise, wrap_for_capture
from app.integrations.windows_mcp.desktop.config import BROWSER_NAMES, PROCESS_PER_MONITOR_DPI_AWARE
from app.integrations.windows_mcp.desktop.views import DesktopState, App, Size, Status
from app.integrations.windows_mcp.tree.service import Tree
from locale import getpreferredencoding
from contextlib import contextmanager
from typing import Optional,Literal
from markdownify import markdownify
from fuzzywuzzy import process
from psutil import Process
from time import sleep
from PIL import Image
import win32api
import win32process
import subprocess
import win32gui
import win32con
import requests
import logging
import base64
import ctypes
import csv
import re
import os
import io
import pythoncom

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)
handler = logging.StreamHandler()
formatter = logging.Formatter('[%(levelname)s] %(message)s')
handler.setFormatter(formatter)
logger.addHandler(handler)

try:  
    ctypes.windll.shcore.SetProcessDpiAwareness(PROCESS_PER_MONITOR_DPI_AWARE)
except Exception:  
    ctypes.windll.user32.SetProcessDPIAware()  

import uiautomation as uia
import pyautogui as pg


class TargetError(ValueError):
    pass


_element_ids = count(1)


class Desktop:
    def __init__(self):
        pythoncom.CoInitialize()
        self.encoding=getpreferredencoding()
        self.tree=Tree(self)
        self.desktop_state=None
        
    def get_resolution(self)->tuple[int,int]:
        return pg.size()
        
    def get_state(self,use_vision:bool=False,use_dom:bool=False,as_bytes:bool=False,scale:float=1.0)->DesktopState:
        sleep(0.1)
        apps=self.get_apps()
        active_app=self.get_active_app(apps)
        if active_app is not None and active_app in apps:
            apps.remove(active_app)
        logger.debug(f"Active app: {active_app}")
        logger.debug(f"Apps: {apps}")
        tree_state=self.tree.get_state(active_app,apps,use_dom=use_dom)
        for node in tree_state.interactive_nodes + tree_state.scrollable_nodes:
            node.element_id = next(_element_ids)
        if use_vision:
            screenshot=self.tree.get_annotated_screenshot(tree_state.interactive_nodes,scale=scale)
            if as_bytes:
                bytes_io=io.BytesIO()
                screenshot.save(bytes_io,format='PNG')
                screenshot=bytes_io.getvalue()
        else:
            screenshot=None
        state = DesktopState(apps= apps,active_app=active_app,screenshot=screenshot,tree_state=tree_state)
        self.desktop_state = state
        return state
    
    def get_window_element_from_element(self,element:uia.Control)->uia.Control|None:
        while element is not None:
            if uia.IsTopLevelWindow(element.NativeWindowHandle):
                return element
            element = element.GetParentControl()
        return None
    
    def get_active_app(self, apps=None)->App|None:
        try:
            handle=uia.GetForegroundWindow()
            for app in (self.get_apps() if apps is None else apps):
                if app.handle!=handle:
                    continue
                return app
        except Exception as ex:
            logger.error(f"Error in get_active_app: {ex}")
        return None
    
    def get_app_status(self,control:uia.Control)->Status:
        if uia.IsIconic(control.NativeWindowHandle):
            return Status.MINIMIZED
        elif uia.IsZoomed(control.NativeWindowHandle):
            return Status.MAXIMIZED
        elif uia.IsWindowVisible(control.NativeWindowHandle):
            return Status.NORMAL
        else:
            return Status.HIDDEN
    
    def get_cursor_location(self)->tuple[int,int]:
        position=pg.position()
        return (position.x,position.y)
    
    def get_element_under_cursor(self)->uia.Control:
        return uia.ControlFromCursor()
    
    def get_apps_from_start_menu(self)->dict[str,str]:
        if hasattr(self, '_cached_start_apps') and self._cached_start_apps:
            return self._cached_start_apps
        command='Get-StartApps | ConvertTo-Csv -NoTypeInformation'
        apps_info,_=self.execute_command(command)
        reader=csv.DictReader(io.StringIO(apps_info))
        self._cached_start_apps = {row.get('Name').lower():row.get('AppID') for row in reader if row.get('Name')}
        return self._cached_start_apps
    
    def execute_command(self,command:str)->tuple[str,int]:
        try:
            ps_command = wrap_for_capture(command)
            encoded = base64.b64encode(ps_command.encode("utf-16le")).decode("ascii")
            result = subprocess.run(
                ['powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
                capture_output=True,
                errors='ignore',
                timeout=25,
                cwd=os.path.expanduser(path='~')
            )
            stdout = result.stdout or ""
            stderr = result.stderr or ""
            stdout = strip_clixml_noise(stdout)
            stderr = strip_clixml_noise(stderr)
            return (stdout or stderr, result.returncode)
        except subprocess.TimeoutExpired:
            return ('Command execution timed out', 1)
        except Exception as e:
            return ('Command execution failed', 1)
        
    def is_app_browser(self,node:uia.Control):
        process=Process(node.ProcessId)
        return process.name() in BROWSER_NAMES
    
    def get_default_language(self)->str:
        locale_name = ctypes.create_unicode_buffer(85)
        if ctypes.windll.kernel32.GetUserDefaultLocaleName(locale_name, len(locale_name)):
            return locale_name.value
        return "unknown"

    def resize_app(self,size:tuple[int,int]=None,loc:tuple[int,int]=None)->tuple[str,int]:
        active_app=self.get_active_app()
        if active_app is None:
            return "No active app found",1
        if active_app.status==Status.MINIMIZED:
            return f"{active_app.name} is minimized",1
        elif active_app.status==Status.MAXIMIZED:
            return f"{active_app.name} is maximized",1
        else:
            app_control=uia.ControlFromHandle(active_app.handle)
            if loc is None:
                x=app_control.BoundingRectangle.left
                y=app_control.BoundingRectangle.top
                loc=(x,y)
            if size is None:
                width=app_control.BoundingRectangle.width()
                height=app_control.BoundingRectangle.height()
                size=(width,height)
            x,y=loc
            width,height=size
            app_control.MoveWindow(x,y,width,height)
            return (f'{active_app.name} resized to {width}x{height} at {x},{y}.',0)
    
    def is_app_running(self,name:str)->bool:
        apps={app.name:app for app in self.get_apps()}
        return process.extractOne(name,list(apps.keys()),score_cutoff=60) is not None
    
    def app(self,mode:Literal['launch','switch','resize'],name:Optional[str]=None,loc:Optional[tuple[int,int]]=None,size:Optional[tuple[int,int]]=None):
        match mode:
            case 'launch':
                response,status=self.launch_app(name)
                if status!=0:
                    return response
                for _ in range(3):
                    if self.is_app_running(name):
                        return f'{name.title()} launched.'
                    sleep(0.15)
                return f'{name.title()} launched.'
            case 'resize':
                response,status=self.resize_app(size=size,loc=loc)
                if status!=0:
                    return response
                else:
                    return response
            case 'switch':
                response,status=self.switch_app(name)
                if status!=0:
                    return response
                else:
                    return response
        
    def launch_app(self,name:str)->tuple[str,int]:
        apps_map=self.get_apps_from_start_menu()
        matched_app=process.extractOne(name,apps_map.keys(),score_cutoff=70)
        if matched_app is None:
            return (f'{name.title()} not found in start menu.',1)
        app_name,_=matched_app
        appid=apps_map.get(app_name)
        if appid is None:
            return (f'{name.title()} not found in start menu.',1)
        if appid.endswith('.exe'):
            command=f"Start-Process '{appid}'"
        else:
            command=f"Start-Process shell:AppsFolder\\{appid}"
        response,status=self.execute_command(command)
        return response,status
    
    def switch_app(self,name:str):
        apps={app.name:app for app in self.get_apps()}
        matched_app:Optional[tuple[str,float]]=process.extractOne(name,list(apps.keys()),score_cutoff=70)
        if matched_app is None:
            return (f'Application {name.title()} not found.',1)
        app_name,_=matched_app
        app=apps.get(app_name)
        target_handle=app.handle

        if uia.IsIconic(target_handle):
            uia.ShowWindow(target_handle, win32con.SW_RESTORE)
            content=f'{app_name.title()} restored from Minimized state.'
        else:
            self.bring_window_to_top(target_handle)
            content=f'Switched to {app_name.title()} window.'
        return content,0
    
    def bring_window_to_top(self,target_handle:int):
        foreground_handle=win32gui.GetForegroundWindow()
        # If no foreground window, we don't need to attach input
        if not foreground_handle or foreground_handle == target_handle:
            try:
                win32gui.SetForegroundWindow(target_handle)
                win32gui.BringWindowToTop(target_handle)
            except Exception:
                pass
            return

        foreground_thread,_=win32process.GetWindowThreadProcessId(foreground_handle)
        target_thread,_=win32process.GetWindowThreadProcessId(target_handle)
        
        # Only attach if threads are different and valid
        should_detach = False
        try:
            ctypes.windll.user32.AllowSetForegroundWindow(-1)
            if foreground_thread != target_thread and foreground_thread != 0 and target_thread != 0:
                try:
                    win32process.AttachThreadInput(foreground_thread,target_thread,True)
                    should_detach = True
                except Exception as e:
                    logger.debug(f'AttachThreadInput failed: {e}')
            
            win32gui.SetForegroundWindow(target_handle)
            win32gui.BringWindowToTop(target_handle)
        except Exception as e:
            logger.error(f'Failed to bring window to top: {e}')
        finally:
            if should_detach:
                try:
                    win32process.AttachThreadInput(foreground_thread,target_thread,False)
                except Exception:
                    # Ignore cleanup errors to prevent stream crash
                    pass
    
    def get_element_handle_from_label(self,label:int)->uia.Control:
        tree_state=self.desktop_state.tree_state
        element_node=tree_state.interactive_nodes[label]
        xpath=element_node.xpath
        element_handle=self.get_element_from_xpath(xpath)
        return element_handle
    
    def get_coordinates_from_label(self,label:int)->tuple[int,int]:
        element_handle=self.get_element_handle_from_label(label)
        bounding_rectangle=element_handle.BoundingRectangle
        return bounding_rectangle.xcenter(),bounding_rectangle.ycenter()
        
    def resolve_target(self, loc, element_id):
        if element_id is None:
            return loc
        if loc is not None:
            raise TargetError("Specify either coordinates or element_id, not both.")
        state = self.desktop_state
        stale = "Target unavailable or changed. Call get_desktop_state again."
        if not state:
            raise TargetError(stale)
        tree = state.tree_state
        node = next((n for n in tree.interactive_nodes + tree.scrollable_nodes
                     if n.element_id == element_id), None)
        if not node or not node.runtime_id or node.bounding_box.width <= 0 or node.bounding_box.height <= 0:
            raise TargetError(stale)
        x, y = node.center.x, node.center.y
        try:
            if state.active_app and uia.GetForegroundWindow() != state.active_app.handle:
                raise TargetError(stale)
            # A hit can be a text child of the requested button or scroll pane.
            hit = uia.ControlFromPoint(x, y)
            for _ in range(16):
                if hit is None:
                    break
                if tuple(hit.GetRuntimeId() or ()) == node.runtime_id:
                    if hit.IsEnabled and not hit.IsOffscreen and self.desktop_state is state:
                        return [x, y]
                    break
                hit = hit.GetParentControl()
        except Exception as exc:
            raise TargetError(stale) from exc
        raise TargetError(stale)

    def click(self,loc:tuple[int,int],button:str='left',clicks:int=2):
        x,y=loc
        self.move(loc)
        for _ in range(clicks):
            gate.check(loc)
            pg.click(x, y, button=button, _pause=False)
            gate.clicked(loc)
            sleep(0.08)

    def type(self,loc:Optional[tuple[int,int]]=None,text:str='',caret_position:Literal['start','end','none']='none',clear:Literal['true','false']='false',press_enter:Literal['true','false']='false'):
        if loc is not None:
            x,y=loc
            self.move(loc)
            gate.check(loc)
            pg.leftClick(x,y)
            gate.clicked(loc)
        if caret_position == 'start':
            pg.press('home')
        elif caret_position == 'end':
            pg.press('end')
        else:
            pass
        if clear=='true':
            pg.sleep(0.5)
            gate.check()
            pg.hotkey('ctrl','a')
            gate.check()
            pg.press('backspace')
        # Windows Unicode keyboard events carry one UTF-16 code unit each.
        for char in text.replace('\r\n', '\n').replace('\r', '\n'):
            gate.check()
            pg.failSafeCheck()
            if char in ('\n', '\t'):
                pg.press('enter' if char == '\n' else 'tab')
            elif char.isascii():
                pg.write(char, _pause=False)
            else:
                encoded = char.encode('utf-16-le')
                for i in range(0, len(encoded), 2):
                    unit = int.from_bytes(encoded[i:i+2], 'little')
                    if not uia.SendUnicodeChar(chr(unit)):
                        raise RuntimeError("Windows blocked keyboard input")
            sleep(0.01)
        if press_enter=='true':
            gate.check()
            pg.press('enter')

    def scroll(self,loc:tuple[int,int]=None,type:Literal['horizontal','vertical']='vertical',direction:Literal['up','down','left','right']='down',wheel_times:int=1)->str|None:
        axes = {"vertical": ("up", "down"), "horizontal": ("left", "right")}
        if direction not in axes.get(type, ()):
            raise ValueError(f"Invalid direction {direction} for {type} scrolling")
        pg.failSafeCheck()
        if loc is not None:
            self.move(loc)
        gate.check(loc)
        if type == "horizontal":
            # PyAutoGUI on Windows maps hscroll to the vertical wheel.
            delta = 120 * wheel_times * (1 if direction == "right" else -1)
            win32api.mouse_event(0x01000, 0, 0, delta, 0)  # MOUSEEVENTF_HWHEEL
        elif direction == "up":
            uia.WheelUp(wheel_times)
        else:
            uia.WheelDown(wheel_times)

    def drag(self,loc:tuple[int,int]):
        x,y=loc
        gate.check(loc)
        pg.dragTo(x,y,duration=0.6)

    def move(self,loc:tuple[int,int]):
        x,y=loc
        pg.moveTo(x, y, duration=0.28, tween=pg.easeInOutQuad, _pause=False)

    def shortcut(self,shortcut:str):
        aliases = {"control": "ctrl", "windows": "win", "escape": "esc", "return": "enter"}
        parts = [part.strip().lower() for part in shortcut.split("+")]
        shortcut = [aliases.get(part, part) for part in parts]
        for key in shortcut:
            if not pg.isValidKey(key):
                raise ValueError(f"Unknown key: {key!r}")
        if len(shortcut)>1:
            pg.hotkey(*shortcut)
        else:
            pg.press(''.join(shortcut))

    def multi_select(self,press_ctrl:Literal['true','false']='false',elements:list[tuple[int,int]|int]=[]):
        if press_ctrl=='true':
            pg.keyDown('ctrl')
        for element in elements:
            if isinstance(element, int):
                x, y = self.get_coordinates_from_label(element)
            else:
                x, y = element
            pg.click(x,y,duration=0.2)
            pg.sleep(0.5)
        pg.keyUp('ctrl')
    
    def multi_edit(self,elements:list[tuple[int,int,str]|tuple[int,str]]):
        for element in elements:
            if len(element) == 2:
                label, text = element
                x, y = self.get_coordinates_from_label(label)
            else:
                x, y, text = element
            self.type((x,y),text=text,clear='true')
    
    def scrape(self,url:str)->str:
        response=requests.get(url,timeout=10)
        html=response.text
        content=markdownify(html=html)
        return content
    
    def get_app_size(self,control:uia.Control):
        window=control.BoundingRectangle
        if window.isempty():
            return Size(width=0,height=0)
        return Size(width=window.width(),height=window.height())
    
    def is_app_visible(self,app)->bool:
        is_minimized=self.get_app_status(app)!=Status.MINIMIZED
        size=self.get_app_size(app)
        area=size.width*size.height
        is_overlay=self.is_overlay_app(app)
        return not is_overlay and is_minimized and area>10
    
    def is_overlay_app(self,element:uia.Control) -> bool:
        no_children = len(element.GetChildren()) == 0
        is_name = "Overlay" in element.Name.strip()
        return no_children or is_name
        
    def get_apps(self) -> list[App]:
        try:
            desktop = uia.GetRootControl()  # Get the desktop control
            children = desktop.GetChildren()
            apps = []
            for depth, child in enumerate(children):
                if isinstance(child,(uia.WindowControl,uia.PaneControl)):
                    if child.NativeWindowHandle in OVERLAY_HANDLES:
                        continue
                    window_pattern=child.GetPattern(uia.PatternId.WindowPattern)
                    if (window_pattern is None):
                        continue
                    if window_pattern.CanMinimize and window_pattern.CanMaximize:
                        status = self.get_app_status(child)
                        size=self.get_app_size(child)
                        apps.append(App(**{
                            "name":child.Name,
                            "depth":depth,
                            "status":status,
                            "size":size,
                            "handle":child.NativeWindowHandle,
                            "process_id":child.ProcessId
                        }))
        except Exception as ex:
            logger.error(f"Error in get_apps: {ex}")
            apps = []
        return apps
    
    def get_xpath_from_element(self,element:uia.Control):
        current=element
        if current is None:
            return ""
        path_parts=[]
        while current is not None:
            parent=current.GetParentControl()
            if parent is None:
                # we are at the root node
                path_parts.append(f'{current.ControlTypeName}')
                break
            children=parent.GetChildren()
            same_type_children=["-".join(map(lambda x:str(x),child.GetRuntimeId())) for child in children if child.ControlType==current.ControlType]
            index=same_type_children.index("-".join(map(lambda x:str(x),current.GetRuntimeId())))
            if same_type_children:
                path_parts.append(f'{current.ControlTypeName}[{index+1}]')
            else:
                path_parts.append(f'{current.ControlTypeName}')
            current=parent
        path_parts.reverse()
        xpath="/".join(path_parts)
        return xpath

    def get_element_from_xpath(self,xpath:str)->uia.Control:
        pattern = re.compile(r'(\w+)(?:\[(\d+)\])?')
        parts=xpath.split("/")
        root=uia.GetRootControl()
        element=root
        for part in parts[1:]:
            match=pattern.fullmatch(part)
            if match is None:
                continue
            control_type, index=match.groups()
            index=int(index) if index else None
            children=element.GetChildren()
            same_type_children=list(filter(lambda x:x.ControlTypeName==control_type,children))
            if index:
                element=same_type_children[index-1]
            else:
                element=same_type_children[0]
        return element
    
    def get_windows_version(self)->str:
        response,status=self.execute_command("(Get-CimInstance Win32_OperatingSystem).Caption")
        if status==0:
            return response.strip()
        return "Windows"
    
    def get_user_account_type(self)->str:
        response,status=self.execute_command("(Get-LocalUser -Name $env:USERNAME).PrincipalSource")
        return "Local Account" if response.strip()=='Local' else "Microsoft Account" if status==0 else "Local Account"
    
    def get_dpi_scaling(self):
        user32 = ctypes.windll.user32
        dpi = user32.GetDpiForSystem()
        return dpi / 96.0
    
    def get_screen_size(self)->Size:
        width, height = uia.GetScreenSize()
        return Size(width=width,height=height)

    def get_screenshot(self):
        from PIL import ImageGrab, Image as PILImage
        try:
            return ImageGrab.grab()
        except Exception:
            try:
                return pg.screenshot()
            except Exception:
                # Safe fallback if desktop screen grab is unavailable
                return PILImage.new("RGB", (1920, 1080), color=(30, 30, 30))
    
    @contextmanager
    def auto_minimize(self):
        try:
            handle = uia.GetForegroundWindow()
            uia.ShowWindow(handle, win32con.SW_MINIMIZE)
            yield
        finally:
            uia.ShowWindow(handle, win32con.SW_RESTORE)
