// Trip settings + Firebase connection.
// Paste the firebaseConfig object from the Firebase console below to turn on
// shared votes and "add a house". Leave it null to run in local-only mode.
window.TRIP = {
  id: "jun2027",
  title: "BSB velovacances 2027",
  checkIn: "2027-06-20",
  checkOut: "2027-06-27",
  guests: 8,
  firebaseConfig: {
    databaseURL: "https://bsbvelovacances-default-rtdb.europe-west1.firebasedatabase.app",
  },
};
