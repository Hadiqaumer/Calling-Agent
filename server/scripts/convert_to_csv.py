import openpyxl
import csv
import sys
import os

files_to_convert = [
    'town.xlsx',
    'inzone.xlsx',
    'shared etisalate.xlsx',
    'FNE Connected Buildings - 202305 (1).xlsx'
]

def convert_excel_to_csv(excel_file):
    csv_file = excel_file.replace('.xlsx', '.csv')
    print(f"Converting {excel_file} to {csv_file}...")
    
    try:
        # Use read_only=True to prevent memory exhaustion for large files
        wb = openpyxl.load_workbook(excel_file, read_only=True, data_only=True)
        sheet = wb.active
        
        with open(csv_file, 'w', newline='', encoding='utf-8') as f:
            c = csv.writer(f)
            for row in sheet.iter_rows(values_only=True):
                c.writerow(row)
                
        print(f"Successfully converted {excel_file}.")
    except Exception as e:
        print(f"Error converting {excel_file}: {str(e)}")

for f in files_to_convert:
    if os.path.exists(f):
        convert_excel_to_csv(f)
    else:
        print(f"File not found: {f}")
