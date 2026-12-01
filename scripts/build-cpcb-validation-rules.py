"""Extract trusted validation lists (including x14 rules) from supplied originals."""
import json
import pathlib
import re
import xml.etree.ElementTree as ET
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
local = lambda tag: tag.split('}')[-1]
result = []
for file in sorted((ROOT / 'frontend/public/templates/cpcb').glob('*.xlsx')):
    with zipfile.ZipFile(file) as archive:
        strings = [''.join(node.itertext()) for node in ET.fromstring(archive.read('xl/sharedStrings.xml')).findall('m:si', NS)] if 'xl/sharedStrings.xml' in archive.namelist() else []
        workbook = ET.fromstring(archive.read('xl/workbook.xml'))
        sheets = {}
        for index, sheet in enumerate(workbook.findall('m:sheets/m:sheet', NS), 1):
            xml = ET.fromstring(archive.read(f'xl/worksheets/sheet{index}.xml'))
            cells = {}
            for cell in xml.findall('m:sheetData/m:row/m:c', NS):
                value = cell.find('m:v', NS)
                text = value.text if value is not None else ''.join(cell.find('m:is', NS).itertext()) if cell.find('m:is', NS) is not None else ''
                if cell.get('t') == 's': text = strings[int(text)]
                if text and cell.find('m:f', NS) is None: cells[cell.get('r')] = text
            sheets[sheet.get('name')] = (xml, cells)
        name, (xml, cells) = next(iter(sheets.items()))
        header_rows = 4 if file.name.startswith('Brand Owner Statewise') else 1
        headers = {address: text for address, text in cells.items() if int(re.search(r'\d+', address)[0]) <= header_rows}
        rules = []
        for node in xml.iter():
            if local(node.tag) != 'dataValidation': continue
            if node.get('type') != 'list': raise ValueError(f'Unsupported validation in {file.name}: {node.attrib}')
            children = {local(child.tag): ''.join(child.itertext()) for child in node}
            formula = children['formula1']
            if formula.startswith('"'):
                allowed = formula[1:-1].split(',')
            else:
                match = re.fullmatch(r"'?([^']+?)'?!\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)", formula)
                if not match or match[2] != match[4]: raise ValueError(formula)
                lookup = sheets[match[1]][1]
                allowed = [lookup.get(f'{match[2]}{row}', '') for row in range(int(match[3]), int(match[5]) + 1)]
            refs = node.get('sqref') or children['sqref']
            for ref in refs.split():
                column = re.match('[A-Z]+', ref)[0]
                rules.append({'column': column, 'field': headers.get(f'{column}1', column), 'allowBlank': node.get('allowBlank') == '1', 'allowed': list(dict.fromkeys(value for value in allowed if value)), 'range': ref})
        applicant = 'Brand Owner' if file.name.startswith('Brand Owner') else 'Importer' if file.name.startswith('Importer') else 'Producer'
        kind = 'sales' if 'Sales' in file.name or 'Statewise' in file.name else 'purchase'
        result.append({'filename': file.name, 'applicantType': applicant, 'dataType': kind, 'sheet': name, 'headerRows': header_rows, 'headers': headers, 'prefilled': {address: text for address, text in cells.items() if header_rows > 1 and int(re.search(r'\d+', address)[0]) > header_rows}, 'rules': rules})
(ROOT / 'backend/src/data/cpcbTemplateRules.json').write_text(json.dumps(result, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
print(f'Extracted {sum(len(item["rules"]) for item in result)} rules from {len(result)} templates')
