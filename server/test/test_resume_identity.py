from app.services.resume_identity import check_resume_name, compare_names, extract_candidate_name


def test_variations_match():
    assert compare_names("Priya Sharma", "Sharma Priya")["status"] == "match"      # order
    assert compare_names("Anil Kumar", "A. Kumar")["status"] == "match"            # initial
    assert compare_names("Bhuvanesh R N", "R. N. Bhuvanesh")["status"] == "match"  # initials + order
    assert compare_names("Priya Sharma", "Priyaa Sharma")["status"] == "match"     # typo


def test_different_person_is_mismatch_but_advisory():
    chk = check_resume_name("Priya Sharma", "Rahul Verma\nrahul@x.com\nSkills: python java sql and more text")
    assert chk["status"] == "mismatch" and chk["needsReview"] is True and chk["extractedName"] == "Rahul Verma"


def test_unreadable_and_missing_name():
    assert check_resume_name("Priya Sharma", "", readable=False)["status"] == "unreadable"
    assert check_resume_name("Priya Sharma", "1234 5678 9012 3456 7890 skills projects experience")["status"] == "not_found"


def test_extracts_labelled_and_heading_names():
    assert extract_candidate_name("RESUME\nBHUVANESH RN\nbhu@x.com") == "Bhuvanesh Rn"
    assert extract_candidate_name("Curriculum Vitae\nName: Priya Sharma | Phone 99999") == "Priya Sharma"
