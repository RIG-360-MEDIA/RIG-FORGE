-- Files that are not opened yet (drawings, models, pictures, video ...) are known by their name, their folder and their day. Pictures: one entry for each folder.

UPDATE prop_def SET choices = choices || '{drawing,model,picture,video,sound,design,map,archive,mail}'::text[]
WHERE item_type = 'office.file' AND name = 'kind';

INSERT INTO prop_def (item_type, name, label, kind, choices, can_filter) VALUES
('office.file', 'pictures', 'Pictures in the folder', 'number', NULL, FALSE);

INSERT INTO format (id, label, endings, state) VALUES
('drawing', 'Drawing', '{dwg,dxf,dwf,dwfx,dgn}', 'store_only'),
('model', 'Building or 3D model', '{rvt,ifc,skp,3dm,max,pln,blend,nwd,nwc,nwf}', 'store_only'),
('picture', 'Picture', '{jpg,jpeg,jfif,png,nef,heic,tif,tiff,webp,bmp}', 'store_only'),
('video', 'Video', '{mp4,mov,avi,mkv,wmv,m4v,3gp,mts}', 'store_only'),
('sound', 'Sound', '{mp3,wav,m4a,aac,ogg,opus,amr}', 'store_only'),
('design', 'Graphic design', '{psd,ai,cdr,indd,eps}', 'store_only'),
('map', 'Map', '{kml,kmz,shp,gpx}', 'store_only'),
('archive', 'Packed files', '{zip,rar,7z}', 'store_only'),
('mail', 'Mail', '{msg,eml}', 'store_only')
ON CONFLICT DO NOTHING;
