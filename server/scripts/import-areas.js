const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');
const { query } = require('../db/postgres');
const { runMigrations } = require('../db/migrations');

const filesToImport = [
  { file: 'town.csv', package: 'TAWN' },
  { file: 'inzone.csv', package: 'INZONE' },
  { file: 'shared etisalate.csv', package: 'ETISALAT' },
  { file: 'FNE Connected Buildings - 202305 (1).csv', package: 'FNE' }
];

async function importAreas() {
  try {
    console.log("Running database migrations first...");
    await runMigrations();

    console.log("Clearing old locations...");
    await query('TRUNCATE TABLE locations');

    for (const fileConfig of filesToImport) {
      const filePath = path.join(__dirname, '../../', fileConfig.file);
      console.log(`Reading CSV file from ${filePath}...`);
      
      if (!fs.existsSync(filePath)) {
        console.error(`${fileConfig.file} not found! Skipping...`);
        continue;
      }

      await new Promise((resolve, reject) => {
        let batch = [];
        let imported = 0;
        const batchSize = 1000;

        async function processBatch(currentBatch) {
          if (currentBatch.length === 0) return;
          const values = [];
          const queryParams = [];
          let paramIndex = 1;
          
          currentBatch.forEach(row => {
            values.push(`($${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++})`);
            
            let ga_id = null, building = null, area_type = null, zone_name = null;
            let retail_4_regions = null, retail_16_areas = null, latitude = null, longitude = null;
            let residential_units = null;
            
            if (fileConfig.package === 'TAWN' || fileConfig.package === 'INZONE') {
               ga_id = row['GAID'];
               building = row['BUILDING'];
               area_type = row['Area_Type'];
               zone_name = row['Zone_NAME'];
               retail_4_regions = row['Retail_4_Regions'];
               retail_16_areas = row['Retail_16_Areas'];
               latitude = row['Latitude'];
               longitude = row['Longitude'];
               if (fileConfig.package === 'INZONE') {
                 residential_units = row['Residential_Units'];
               }
            } else if (fileConfig.package === 'ETISALAT') {
               ga_id = row['EID'];
               building = row['TOWERS/COMMUNITY'];
               zone_name = row['AREA'];
               area_type = row['PROPERTY TYPE'];
            } else if (fileConfig.package === 'FNE') {
               ga_id = row['GID'];
               building = row['Building_Name'];
               zone_name = row['Zone_NAME'];
               latitude = row['Latitude'];
               longitude = row['Longitude'];
            }
            
            let parsedLat = parseFloat(latitude);
            let parsedLon = parseFloat(longitude);
            if (isNaN(parsedLat) || parsedLat < -90 || parsedLat > 90) parsedLat = null;
            if (isNaN(parsedLon) || parsedLon < -180 || parsedLon > 180) parsedLon = null;
            
            queryParams.push(
              ga_id ? String(ga_id) : null,
              building ? String(building) : null,
              area_type ? String(area_type) : null,
              zone_name ? String(zone_name) : null,
              retail_4_regions ? String(retail_4_regions) : null,
              retail_16_areas ? String(retail_16_areas) : null,
              parsedLat,
              parsedLon,
              fileConfig.package,
              residential_units ? String(residential_units) : null
            );
          });

          const sql = `
            INSERT INTO locations (
              ga_id, building, area_type, zone_name, retail_4_regions, retail_16_areas, latitude, longitude, package, residential_units
            ) VALUES ${values.join(', ')}
          `;
          
          await query(sql, queryParams);
          imported += currentBatch.length;
          process.stdout.write(`\rImported ${imported} from ${fileConfig.package}...`);
        }

        const stream = fs.createReadStream(filePath)
          .pipe(csv())
          .on('data', async (data) => {
            batch.push(data);
            if (batch.length >= batchSize) {
              stream.pause();
              const currentBatch = batch;
              batch = [];
              try {
                await processBatch(currentBatch);
                stream.resume();
              } catch (e) {
                reject(e);
              }
            }
          })
          .on('end', async () => {
            try {
              if (batch.length > 0) {
                await processBatch(batch);
              }
              console.log(`\nCompleted ${fileConfig.package} import!`);
              resolve();
            } catch (e) {
              reject(e);
            }
          })
          .on('error', (error) => {
            reject(error);
          });
      });
    }

    console.log("All imports complete!");
    process.exit(0);

  } catch (err) {
    console.error("Error during import:", err);
    process.exit(1);
  }
}

importAreas();
