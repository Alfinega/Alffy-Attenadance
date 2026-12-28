insert into classes (level) values ('S1'),('S2'),('S3'),('S4') on conflict do nothing;
insert into subjects (name, sort_order) values
 ('English Language',0),('Mathematics',1),('Physics',2),('Chemistry',3),('Biology',4),('Geography',5),
 ('History & Political Education',6),('Religious Education',7),('Entrepreneurship',8),('Fine Art',9),
 ('Kiswahili',10),('Physical Education',11),('Information Technology',12),('Agriculture',13)
on conflict do nothing;
